import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type PublicAuditXmlJson,
  type PublicClassifyRequest,
} from '@saas-fiscal/shared';
import type { Queue } from 'bullmq';
import { Decimal } from 'decimal.js';
import { randomUUID } from 'node:crypto';

import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { normalizeText } from '../ai-copilot/cache-key';
import { RagPipelineService } from '../ai-copilot/rag/rag-pipeline.service';
import { computeSemaphore } from '../audit/pareto.service';
import { QuotaService } from '../billing/quota.service';
import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import type { TaxRegimeKind } from '../fiscal-engine/fiscal-engine.types';
import type {
  RtcAuditJobData,
  XmlIngestJobData,
} from '../ingestion/ingestion.service';
import { StorageService } from '../ingestion/storage.service';
import { parseFiscalXml } from '../ingestion/xml-parser';
import {
  extractXmlsFromZip,
  MAX_SINGLE_XML_BYTES,
} from '../ingestion/zip-extractor';
import type { ApiKeyAuthContext } from './api-key.types';
import { PUBLIC_API_MAX_XMLS_PER_BATCH } from './api-key.types';

const ACTIVE_FINDING_STATUSES = [
  'OPEN',
  'IN_REVIEW',
  'MANUAL_REVIEW',
] as const;

@Injectable()
export class PublicApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: FiscalEngineService,
    private readonly storage: StorageService,
    private readonly quotas: QuotaService,
    private readonly rag: RagPipelineService,
    @InjectQueue('xml-ingest') private readonly ingestQueue: Queue,
  ) {}

  async auditXmlSync(input: {
    auth: ApiKeyAuthContext;
    xmlUtf8: string;
    competence?: string;
    clientCnpj?: string;
  }) {
    const xmlBuffer = Buffer.from(input.xmlUtf8, 'utf8');
    if (xmlBuffer.byteLength === 0) {
      throw ApiException.validation('XML vazio');
    }
    if (xmlBuffer.byteLength > MAX_SINGLE_XML_BYTES) {
      throw new ApiException(
        ErrorCodes.BATCH_TOO_LARGE,
        'XML individual excede o limite de 10 MiB',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    let parsed;
    try {
      parsed = parseFiscalXml(input.xmlUtf8);
    } catch (error) {
      throw ApiException.validation(
        error instanceof Error ? error.message : 'XML inválido',
      );
    }

    if (parsed.docType === 'CTE') {
      throw ApiException.validation('CT-e não é suportado nesta rota');
    }

    const competence =
      input.competence ?? competenceFromAccessKeyOrIssuedAt(parsed);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) {
      throw ApiException.validation('competence deve ser YYYY-MM');
    }

    const taxRegime = await this.resolveTaxRegime({
      tenantId: input.auth.tenantId,
      clientCnpj: input.clientCnpj,
      crt: parsed.crt,
    });

    const meta = await this.requireFiscalMeta(input.auth.tenantId);
    const audit = await this.engine.auditInvoice({
      accessKey44: parsed.accessKey44,
      xmlContent: input.xmlUtf8,
      competence,
      taxRegime,
      crt: parsed.crt,
      items: parsed.items.map((item) => ({
        itemNumber: item.itemNumber,
        ncm: item.ncm,
        cfop: item.cfop,
        xProd: item.xProd,
        totalValueBrl: item.totalValueBrl,
        declaredCst: item.declaredCst,
        declaredCclasstrib: item.declaredCclasstrib,
        declaredCbsBrl: item.declaredCbsBrl,
        declaredIbsBrl: item.declaredIbsBrl,
        hasIbscbsGroup: item.hasIbscbsGroup,
      })),
    });

    return {
      accessKey44: parsed.accessKey44,
      docType: parsed.docType as 'NFE' | 'NFCE' | 'NFSE',
      xsdValid: audit.xsdValid,
      calcCbsBrl: audit.calcCbsBrl,
      calcIbsBrl: audit.calcIbsBrl,
      rtcLatencyMs: audit.rtcLatencyMs,
      findings: audit.findings.map((f) => ({
        code: f.code,
        severity: f.severity,
        riskBrl: new Decimal(f.riskBrl).toFixed(2),
        title: f.title,
        legalBasisRef: f.legalBasisRef,
        legalBasisText: f.legalBasisText,
        itemNumber: f.itemNumber,
      })),
      persisted: false as const,
      meta,
    };
  }

  async createBatch(input: {
    auth: ApiKeyAuthContext;
    clientCnpj: string;
    competence: string;
    fileName: string;
    buffer: Buffer;
  }) {
    const { auth, clientCnpj, competence, fileName, buffer } = input;
    if (buffer.byteLength === 0) {
      throw ApiException.validation('Arquivo vazio');
    }
    if (buffer.byteLength > 200 * 1024 * 1024) {
      throw new ApiException(
        ErrorCodes.BATCH_TOO_LARGE,
        'Arquivo excede o limite de upload',
        HttpStatus.BAD_REQUEST,
      );
    }

    const lower = fileName.toLowerCase();
    const isZip = lower.endsWith('.zip');
    const isXml = lower.endsWith('.xml');
    if (!isZip && !isXml) {
      throw ApiException.validation('Apenas arquivos .xml ou .zip são aceitos');
    }
    if (isXml && buffer.byteLength > MAX_SINGLE_XML_BYTES) {
      throw new ApiException(
        ErrorCodes.BATCH_TOO_LARGE,
        'XML individual excede o limite de 10 MiB',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    // Contagem antes de criar o lote (CA-67.26).
    if (isZip) {
      const files = await extractXmlsFromZip(buffer);
      if (files.length > PUBLIC_API_MAX_XMLS_PER_BATCH) {
        throw new ApiException(
          ErrorCodes.BATCH_TOO_LARGE,
          `Lote excede o limite de ${PUBLIC_API_MAX_XMLS_PER_BATCH} XMLs`,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (files.length === 0) {
        throw ApiException.validation('ZIP sem XMLs');
      }
    }

    const client = await this.prisma.withTenant(auth.tenantId, async (tx) => {
      return tx.client.findFirst({
        where: {
          tenantId: auth.tenantId,
          cnpj: clientCnpj,
          active: true,
        },
        select: { id: true },
      });
    });
    if (!client) {
      throw new ApiException(
        ErrorCodes.CLIENT_NOT_FOUND,
        'Cliente não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    const batchId = randomUUID();
    const ext = isZip ? '.zip' : '.xml';
    const archiveKey = `${auth.tenantId}/${client.id}/${competence}/${batchId}/archive${ext}`;
    const container: NonNullable<XmlIngestJobData['container']> = isZip
      ? 'ZIP'
      : 'XML';
    // XML unitário: cota já reservada nesta TX (N1). ZIP: worker reserva após extração.
    const quotaReserved = isXml;
    const meta = await this.requireFiscalMeta(auth.tenantId);

    // N1: reserva/assert + create do lote na MESMA transação (cota atômica).
    // totalFiles > 0 entra na soma de countXmlsInCurrentMonth sob FOR UPDATE.
    const batch = await this.prisma.withTenant(auth.tenantId, async (tx) => {
      if (isXml) {
        await this.quotas.reserveXmlQuota(tx, auth.tenantId, 1);
      } else {
        await this.quotas.assertXmlQuotaAvailable(tx, auth.tenantId);
      }
      return tx.xmlBatch.create({
        data: {
          id: batchId,
          tenantId: auth.tenantId,
          clientId: client.id,
          source: 'PUBLIC_API',
          status: 'QUEUED',
          competence,
          totalFiles: isXml ? 1 : 0,
          processedFiles: 0,
          failedFiles: 0,
          r2ArchiveKey: archiveKey,
          uploadedBy: null,
        },
      });
    });

    try {
      await this.storage.putObject(
        archiveKey,
        buffer,
        isZip ? 'application/zip' : 'application/xml',
      );
    } catch (error) {
      // putObject falhou: marca FAILED e zera totalFiles para liberar a cota.
      await this.prisma.withTenant(auth.tenantId, async (tx) => {
        await tx.xmlBatch.update({
          where: { id: batch.id },
          data: {
            status: 'FAILED',
            totalFiles: 0,
            errorSummary:
              error instanceof Error
                ? error.message.slice(0, 500)
                : 'Falha ao gravar arquivo no storage',
          },
        });
      });
      throw new ApiException(
        ErrorCodes.STORAGE_ERROR,
        'Falha ao gravar arquivo do lote',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    await this.prisma.withTenant(auth.tenantId, async (tx) => {
      await tx.auditLog.create({
        data: {
          actorType: 'API_KEY',
          actorId: auth.apiKeyId,
          tenantId: auth.tenantId,
          action: 'PUBLIC_API_BATCH_CREATED',
          targetType: 'xml_batch',
          targetId: batch.id,
          payloadJson: {
            clientId: client.id,
            competence,
            source: 'PUBLIC_API',
          },
        },
      });
    });

    await this.ingestQueue.add(
      'ingest',
      {
        tenantId: auth.tenantId,
        batchId: batch.id,
        clientId: client.id,
        competence,
        archiveKey,
        container,
        origin: 'PUBLIC_API',
        // Evita segunda cobrança no xml-ingest (coerente com captura R3-B1 / N3).
        ...(quotaReserved ? { quotaReserved: true as const } : {}),
      } satisfies XmlIngestJobData,
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    return {
      batchId: batch.id,
      status: 'QUEUED' as const,
      clientId: client.id,
      competence,
      statusUrl: `/api/v1/audits/batches/${batch.id}`,
      meta,
    };
  }

  async getBatchStatus(auth: ApiKeyAuthContext, batchId: string) {
    const meta = await this.requireFiscalMeta(auth.tenantId);
    return this.prisma.withTenant(auth.tenantId, async (tx) => {
      const batch = await tx.xmlBatch.findFirst({
        where: { id: batchId, tenantId: auth.tenantId },
        include: {
          client: { select: { cnpj: true } },
        },
      });
      if (!batch || batch.source !== 'PUBLIC_API') {
        throw new ApiException(
          ErrorCodes.BATCH_NOT_FOUND,
          'Lote não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      let summary: {
        totalRiskBrl: string;
        findingsCount: number;
        criticalCount: number;
      } | null = null;

      if (batch.status === 'COMPLETED' || batch.status === 'FAILED') {
        const findings = await tx.fiscalFinding.findMany({
          where: {
            tenantId: auth.tenantId,
            invoice: { batchId: batch.id },
          },
          select: { riskBrl: true, severity: true },
        });
        let totalRisk = new Decimal(0);
        let criticalCount = 0;
        for (const f of findings) {
          totalRisk = totalRisk.plus(new Decimal(f.riskBrl.toString()));
          if (f.severity === 'CRITICAL' || f.severity === 'HIGH') {
            criticalCount += 1;
          }
        }
        summary = {
          totalRiskBrl: totalRisk.toFixed(2),
          findingsCount: findings.length,
          criticalCount,
        };
      }

      return {
        batchId: batch.id,
        status: batch.status,
        source: 'PUBLIC_API' as const,
        competence: batch.competence,
        clientCnpj: batch.client?.cnpj ?? null,
        totalFiles: batch.totalFiles,
        processedFiles: batch.processedFiles,
        failedFiles: batch.failedFiles,
        avgRtcLatencyMs: batch.avgRtcLatencyMs,
        errorSummary: batch.errorSummary,
        summary,
        createdAt: batch.createdAt.toISOString(),
        finishedAt: batch.finishedAt?.toISOString() ?? null,
        meta,
      };
    });
  }

  async riskSummary(input: {
    auth: ApiKeyAuthContext;
    cnpj: string;
    competence: string;
  }) {
    const meta = await this.requireFiscalMeta(input.auth.tenantId);
    return this.prisma.withTenant(input.auth.tenantId, async (tx) => {
      const client = await tx.client.findFirst({
        where: {
          tenantId: input.auth.tenantId,
          cnpj: input.cnpj,
        },
        select: { id: true, cnpj: true, razaoSocial: true },
      });
      if (!client) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Cliente não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const findings = await tx.fiscalFinding.findMany({
        where: {
          tenantId: input.auth.tenantId,
          clientId: client.id,
          competence: input.competence,
          status: { in: [...ACTIVE_FINDING_STATUSES] },
        },
        select: {
          id: true,
          code: true,
          severity: true,
          riskBrl: true,
          legalBasisRef: true,
          status: true,
        },
        orderBy: { riskBrl: 'desc' },
        take: 10,
      });

      const allActive = await tx.fiscalFinding.findMany({
        where: {
          tenantId: input.auth.tenantId,
          clientId: client.id,
          competence: input.competence,
          status: { in: [...ACTIVE_FINDING_STATUSES] },
        },
        select: { severity: true, riskBrl: true },
      });

      const invoicesAudited = await tx.invoice.count({
        where: {
          tenantId: input.auth.tenantId,
          clientId: client.id,
          competence: input.competence,
          rtcLatencyMs: { not: null },
        },
      });

      let totalRisk = new Decimal(0);
      let criticalCount = 0;
      let hasCriticalOrHigh = false;
      let hasMedium = false;
      for (const f of allActive) {
        const risk = new Decimal(f.riskBrl.toString());
        totalRisk = totalRisk.plus(risk);
        if (f.severity === 'CRITICAL' || f.severity === 'HIGH') {
          criticalCount += 1;
          hasCriticalOrHigh = true;
        }
        if (f.severity === 'MEDIUM') {
          hasMedium = true;
        }
      }

      const semaphore = computeSemaphore({
        hasCriticalOrHigh,
        hasMedium,
        sumRiskBrl: totalRisk,
        inPareto80WithRisk: totalRisk.gt(0),
      });

      return {
        cnpj: client.cnpj,
        razaoSocial: client.razaoSocial,
        competence: input.competence,
        totalRiskBrl: totalRisk.toFixed(2),
        totalInvoicesAudited: invoicesAudited,
        criticalCount,
        openFindingsCount: allActive.length,
        semaphore: allActive.length === 0 ? ('GREEN' as const) : semaphore,
        topFindings: findings.map((f) => ({
          id: f.id,
          code: f.code,
          severity: f.severity,
          riskBrl: new Decimal(f.riskBrl.toString()).toFixed(2),
          legalBasisRef: f.legalBasisRef,
          status: f.status,
        })),
        meta,
      };
    });
  }

  async classify(input: {
    auth: ApiKeyAuthContext;
    body: PublicClassifyRequest;
  }) {
    const { auth, body } = input;
    const client = await this.prisma.withTenant(auth.tenantId, async (tx) => {
      return tx.client.findFirst({
        where: {
          tenantId: auth.tenantId,
          cnpj: body.clientCnpj,
          active: true,
        },
      });
    });
    if (!client) {
      throw new ApiException(
        ErrorCodes.CLIENT_NOT_FOUND,
        'Cliente não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    const normalizedDescription =
      normalizeText(body.xProd).slice(0, 200) || body.xProd;

    // O1: não cria PENDING_AI antes do classify (evita órfã em 402).
    const existing = await this.prisma.withTenant(auth.tenantId, async (tx) => {
      return tx.clientProductCatalog.findUnique({
        where: {
          tenantId_clientId_ncm_normalizedDescription: {
            tenantId: auth.tenantId,
            clientId: client.id,
            ncm: body.ncm,
            normalizedDescription,
          },
        },
        select: { id: true, status: true },
      });
    });
    const wasApproved = existing?.status === 'APPROVED';

    // Sem userId de tenant_user: ator é API_KEY (CA-67.29 — ai_usage_logs.client_id).
    const result = await this.rag.classify({
      tenantId: auth.tenantId,
      clientId: client.id,
      userId: null,
      ncm: body.ncm,
      cfop: body.cfop,
      xProd: body.xProd,
      cst: body.cst ?? null,
      cClassTrib: body.cClassTrib ?? null,
      competence: body.competence,
      piiContext: {
        companyNames: [
          client.razaoSocial,
          client.nomeFantasia ?? '',
        ].filter((v) => v.length > 0),
        personNames: client.contactName ? [client.contactName] : [],
      },
    });

    const persistSuggestion =
      result.status === 'AI_SUGGESTED' ? result.suggestion : null;

    const updated = await this.prisma.withTenant(auth.tenantId, async (tx) => {
      const row = await tx.clientProductCatalog.upsert({
        where: {
          tenantId_clientId_ncm_normalizedDescription: {
            tenantId: auth.tenantId,
            clientId: client.id,
            ncm: body.ncm,
            normalizedDescription,
          },
        },
        create: {
          tenantId: auth.tenantId,
          clientId: client.id,
          ncm: body.ncm,
          cfopDefault: body.cfop,
          normalizedDescription,
          sampleDescription: body.xProd.slice(0, 200),
          suggestedCst: persistSuggestion?.chosenCst ?? null,
          suggestedCclasstrib: persistSuggestion?.chosenCclasstrib ?? null,
          aiConfidence: persistSuggestion?.confidence ?? null,
          aiExplanation: persistSuggestion?.explanationPtBr ?? null,
          legalBasisRef: persistSuggestion?.legalBasisRef ?? null,
          status: result.status,
          fiscalRuleVersionId: result.meta.fiscalRuleVersionId,
        },
        update: {
          sampleDescription: body.xProd.slice(0, 200),
          cfopDefault: body.cfop,
          suggestedCst: persistSuggestion?.chosenCst ?? null,
          suggestedCclasstrib: persistSuggestion?.chosenCclasstrib ?? null,
          aiConfidence: persistSuggestion?.confidence ?? null,
          aiExplanation: persistSuggestion?.explanationPtBr ?? null,
          legalBasisRef: persistSuggestion?.legalBasisRef ?? null,
          // Nunca aprova pela API; preserva APPROVED humano (CA-67.29, CA-67.30).
          status: wasApproved ? 'APPROVED' : result.status,
          fiscalRuleVersionId: result.meta.fiscalRuleVersionId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorType: 'API_KEY',
          actorId: auth.apiKeyId,
          tenantId: auth.tenantId,
          action: 'PUBLIC_API_CLASSIFY_SUGGESTED',
          targetType: 'client_product_catalog',
          targetId: row.id,
          payloadJson: {
            catalogStatus: row.status,
            clientId: client.id,
            ncm: body.ncm,
          },
        },
      });
      return row;
    });

    const suggestion = result.suggestion ?? {
      chosenCst: '',
      chosenCclasstrib: '',
      confidence: 0,
      legalBasisRef: '',
      explanationPtBr: '',
      needsManualReview: true,
    };

    return {
      ...suggestion,
      catalogId: updated.id,
      catalogStatus: updated.status as
        | 'AI_SUGGESTED'
        | 'MANUAL_REVIEW'
        | 'APPROVED',
      meta: result.meta,
    };
  }

  /** Expõe para testes / rota JSON de auditoria. */
  async auditXmlFromJson(auth: ApiKeyAuthContext, body: PublicAuditXmlJson) {
    return this.auditXmlSync({
      auth,
      xmlUtf8: body.xmlUtf8,
      competence: body.competence,
      clientCnpj: body.clientCnpj,
    });
  }

  private async resolveTaxRegime(input: {
    tenantId: string;
    clientCnpj?: string;
    crt?: number;
  }): Promise<TaxRegimeKind> {
    if (input.clientCnpj) {
      const client = await this.prisma.withTenant(input.tenantId, async (tx) => {
        return tx.client.findFirst({
          where: {
            tenantId: input.tenantId,
            cnpj: input.clientCnpj,
            active: true,
          },
          select: { taxRegime: true },
        });
      });
      if (!client) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Cliente não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      return client.taxRegime as TaxRegimeKind;
    }

    // Sem clientCnpj: só CRT determinístico (CA-67.45). CRT 3 não distingue
    // LUCRO_PRESUMIDO vs LUCRO_REAL → VALIDATION_FAILED.
    if (input.crt === 1 || input.crt === 2) {
      return 'SIMPLES_NACIONAL';
    }
    if (input.crt === 4) {
      return 'MEI';
    }
    throw ApiException.validation(
      'Regime tributário não determinável: informe clientCnpj ou XML com CRT 1/2/4',
    );
  }

  private async requireFiscalMeta(tenantId: string) {
    const active = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.fiscalRuleVersion.findFirst({
        where: { isActive: true },
        orderBy: { deployedAt: 'desc' },
      });
    });
    if (!active) {
      throw new ApiException(
        ErrorCodes.INTERNAL_ERROR,
        'Nenhuma versão fiscal ativa disponível',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return {
      fiscalRuleVersionId: active.id,
      rtcRegularVersion: active.rtcRegularVersion,
      cclasstribDate: active.cclasstribDate.toISOString().slice(0, 10),
      siscomexNcmDate: active.siscomexNcmDate.toISOString().slice(0, 10),
      disclaimer: CRC_DISCLAIMER,
    };
  }
}

/**
 * Competência do documento sem converter fuso (CA-67.44):
 * AAMM da chave de acesso (posições 3–6) quando disponível; senão YYYY-MM civil de issuedAt.
 */
function competenceFromAccessKeyOrIssuedAt(parsed: {
  accessKey44: string;
  issuedAt: Date;
}): string {
  const aamm = parsed.accessKey44.slice(2, 6);
  if (/^\d{4}$/.test(aamm)) {
    const yy = Number(aamm.slice(0, 2));
    const mm = aamm.slice(2, 4);
    const month = Number(mm);
    if (month >= 1 && month <= 12) {
      const year = 2000 + yy;
      return `${year}-${mm}`;
    }
  }
  const y = parsed.issuedAt.getFullYear();
  const m = String(parsed.issuedAt.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

// Mantém o tipo do job de auditoria referenciado (evita tree-shake acidental em testes).
export type { RtcAuditJobData };
