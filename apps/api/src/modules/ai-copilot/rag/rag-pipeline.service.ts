import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  aiClassifyOutputSchema,
  aiExplainFindingOutputSchema,
  aiPricingExplanationOutputSchema,
  aiReportExecutiveSummaryOutputSchema,
  type AiClassifyOutput,
  type AiExplainFindingOutput,
  type AiPricingExplanationOutput,
  type AiReportExecutiveSummaryOutput,
} from '@saas-fiscal/shared';

import { ApiException } from '../../../common/errors/api.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AiGatewayService } from '../ai-gateway.service';
import type { ClassificationCandidate, PiiContext } from '../ai.types';
import { stripPiiFromText } from '../pii-stripper';
import {
  buildClosedCandidates,
  competenceToDate,
  toCatalogRows,
} from './candidates';
import {
  collectLlmOutputText,
  extractDeterministicNumbers,
  findDivergentMoneyOrPercent,
} from './monetary-guardrail';
import { validateClassifyOutput } from './post-validate';
import {
  CLASSIFY_CORRECTIVE_HINT,
  CLASSIFY_SYSTEM_PROMPT,
  EXPLAIN_FINDING_SYSTEM_PROMPT,
  PRICING_EXPLAIN_SYSTEM_PROMPT,
  REPORT_SUMMARY_SYSTEM_PROMPT,
} from './prompts';

export type FiscalMeta = {
  fiscalRuleVersionId: string;
  rtcRegularVersion: string;
  cclasstribDate: string;
  siscomexNcmDate: string;
  disclaimer: string;
};

@Injectable()
export class RagPipelineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
  ) {}

  async requireFiscalMeta(tenantId: string): Promise<FiscalMeta> {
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

  async loadCandidates(input: {
    tenantId: string;
    fiscalRuleVersionId: string;
    ncm: string;
    competence?: string;
  }): Promise<{
    candidates: ClassificationCandidate[];
    legalBasisRefs: string[];
  }> {
    const rows = await this.prisma.withTenant(input.tenantId, async (tx) => {
      return tx.fiscalCatalogTable.findMany({
        where: { fiscalRuleVersionId: input.fiscalRuleVersionId },
      });
    });
    return buildClosedCandidates({
      rows: toCatalogRows(rows),
      ncm: input.ncm,
      onDate: competenceToDate(input.competence),
    });
  }

  async classify(input: {
    tenantId: string;
    clientId: string;
    /** Ausente/vazio quando o ator é API Key (não há tenant_user). */
    userId?: string | null;
    ncm: string;
    cfop: string;
    xProd: string;
    cst?: string | null;
    cClassTrib?: string | null;
    competence?: string;
    piiContext?: PiiContext;
  }): Promise<{
    status: 'AI_SUGGESTED' | 'MANUAL_REVIEW';
    suggestion: AiClassifyOutput | null;
    llmCalls: number;
    cacheHit: boolean;
    credits: number;
    meta: FiscalMeta;
    candidates: ClassificationCandidate[];
  }> {
    const meta = await this.requireFiscalMeta(input.tenantId);
    const closed = await this.loadCandidates({
      tenantId: input.tenantId,
      fiscalRuleVersionId: meta.fiscalRuleVersionId,
      ncm: input.ncm,
      competence: input.competence,
    });

    if (closed.candidates.length === 0) {
      await this.gateway.completeStructured({
        tenantId: input.tenantId,
        clientId: input.clientId,
        userId: input.userId,
        feature: 'CLASSIFY_CCLASSTRIB',
        schema: aiClassifyOutputSchema,
        systemPrompt: CLASSIFY_SYSTEM_PROMPT,
        userPayload: { ncm: input.ncm, cfop: input.cfop },
        skipLlm: true,
        skipReason: 'no_candidates',
      });
      return {
        status: 'MANUAL_REVIEW',
        suggestion: null,
        llmCalls: 0,
        cacheHit: false,
        credits: 0,
        meta,
        candidates: [],
      };
    }

    const userPayload = {
      ncm: input.ncm,
      cfop: input.cfop,
      xProd: input.xProd,
      declaredCst: input.cst ?? null,
      declaredCclasstrib: input.cClassTrib ?? null,
      candidates: closed.candidates,
      legalBasis: closed.legalBasisRefs,
      fiscalRuleVersionId: meta.fiscalRuleVersionId,
    };

    const cacheSafeXProd = stripPiiFromText(input.xProd, input.piiContext);
    const first = await this.gateway.completeStructured({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: 'CLASSIFY_CCLASSTRIB',
      schema: aiClassifyOutputSchema,
      systemPrompt: CLASSIFY_SYSTEM_PROMPT,
      userPayload,
      piiContext: input.piiContext,
      cacheKeyParts: {
        ncm: input.ncm,
        xProd: cacheSafeXProd,
        cfop: input.cfop,
        fiscalRuleVersionId: meta.fiscalRuleVersionId,
      },
    });

    if (first.cacheHit && first.data) {
      const cachedValidation = validateClassifyOutput(
        first.data,
        closed.candidates,
        closed.legalBasisRefs,
      );
      if (cachedValidation.ok) {
        return {
          status: 'AI_SUGGESTED',
          suggestion: cachedValidation.output,
          llmCalls: 0,
          cacheHit: true,
          credits: 0,
          meta,
          candidates: closed.candidates,
        };
      }
    }

    const firstValidation = validateClassifyOutput(
      first.data,
      closed.candidates,
      closed.legalBasisRefs,
    );
    if (firstValidation.ok) {
      await this.gateway.persistClassificationCache({
        ncm: input.ncm,
        xProd: cacheSafeXProd,
        cfop: input.cfop,
        fiscalRuleVersionId: meta.fiscalRuleVersionId,
        responseJson: firstValidation.output,
        provider: first.provider,
        model: first.model,
        piiContext: input.piiContext,
      });
      return {
        status: 'AI_SUGGESTED',
        suggestion: firstValidation.output,
        llmCalls: first.llmCalls,
        cacheHit: false,
        credits: first.credits,
        meta,
        candidates: closed.candidates,
      };
    }

    if (firstValidation.reason === 'needs_manual_review') {
      return {
        status: 'MANUAL_REVIEW',
        suggestion: null,
        llmCalls: first.llmCalls,
        cacheHit: false,
        credits: first.credits,
        meta,
        candidates: closed.candidates,
      };
    }

    const retry = await this.gateway.completeStructuredRetry({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: 'CLASSIFY_CCLASSTRIB',
      schema: aiClassifyOutputSchema,
      systemPrompt: `${CLASSIFY_SYSTEM_PROMPT} ${CLASSIFY_CORRECTIVE_HINT}`,
      userPayload: {
        ...userPayload,
        previousRejection: firstValidation.reason,
      },
      piiContext: input.piiContext,
    });

    const retryValidation = validateClassifyOutput(
      retry.data,
      closed.candidates,
      closed.legalBasisRefs,
    );
    if (retryValidation.ok) {
      await this.gateway.persistClassificationCache({
        ncm: input.ncm,
        xProd: cacheSafeXProd,
        cfop: input.cfop,
        fiscalRuleVersionId: meta.fiscalRuleVersionId,
        responseJson: retryValidation.output,
        provider: retry.provider,
        model: retry.model,
        piiContext: input.piiContext,
      });
      return {
        status: 'AI_SUGGESTED',
        suggestion: retryValidation.output,
        llmCalls: first.llmCalls + retry.llmCalls,
        cacheHit: false,
        credits: first.credits,
        meta,
        candidates: closed.candidates,
      };
    }

    return {
      status: 'MANUAL_REVIEW',
      suggestion: null,
      llmCalls: first.llmCalls + retry.llmCalls,
      cacheHit: false,
      credits: first.credits,
      meta,
      candidates: closed.candidates,
    };
  }

  async explainFinding(input: {
    tenantId: string;
    clientId: string;
    userId: string;
    finding: {
      code: string;
      title: string;
      riskBrl: string;
      legalBasisRef: string;
      legalBasisText: string | null;
      detailsJson: unknown;
      competence: string;
    };
    piiContext?: PiiContext;
  }): Promise<{ data: AiExplainFindingOutput; meta: FiscalMeta }> {
    const meta = await this.requireFiscalMeta(input.tenantId);
    const result = await this.gateway.completeStructured({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: 'EXPLAIN_FINDING',
      schema: aiExplainFindingOutputSchema,
      systemPrompt: EXPLAIN_FINDING_SYSTEM_PROMPT,
      userPayload: {
        code: input.finding.code,
        title: input.finding.title,
        riskBrl: input.finding.riskBrl,
        legalBasisRef: input.finding.legalBasisRef,
        legalBasisText: input.finding.legalBasisText,
        details: input.finding.detailsJson,
        competence: input.finding.competence,
      },
      piiContext: input.piiContext,
    });
    if (!result.data) {
      throw new ApiException(
        ErrorCodes.AI_OUTPUT_INVALID,
        'A IA não retornou uma explicação válida',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return { data: result.data, meta };
  }

  async executiveSummary(input: {
    tenantId: string;
    clientId: string;
    userId: string;
    aggregates: unknown;
    piiContext?: PiiContext;
  }): Promise<{ data: AiReportExecutiveSummaryOutput; meta: FiscalMeta }> {
    const meta = await this.requireFiscalMeta(input.tenantId);
    const result = await this.gateway.completeStructured({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: 'REPORT_EXECUTIVE_SUMMARY',
      schema: aiReportExecutiveSummaryOutputSchema,
      systemPrompt: REPORT_SUMMARY_SYSTEM_PROMPT,
      userPayload: { aggregates: input.aggregates },
      piiContext: input.piiContext,
    });
    if (!result.data) {
      throw new ApiException(
        ErrorCodes.AI_OUTPUT_INVALID,
        'A IA não retornou um resumo executivo válido',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    this.assertNoMonetaryDivergence(input.aggregates, result.data);
    return { data: result.data, meta };
  }

  async explainPricing(input: {
    tenantId: string;
    clientId: string;
    userId: string;
    category?: string;
    deterministicValues: unknown;
    piiContext?: PiiContext;
  }): Promise<{ data: AiPricingExplanationOutput; meta: FiscalMeta }> {
    const meta = await this.requireFiscalMeta(input.tenantId);
    const result = await this.gateway.completeStructured({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: 'PRICING_EXPLANATION',
      schema: aiPricingExplanationOutputSchema,
      systemPrompt: PRICING_EXPLAIN_SYSTEM_PROMPT,
      userPayload: {
        category: input.category ?? null,
        deterministicValues: input.deterministicValues,
      },
      piiContext: input.piiContext,
    });
    if (!result.data) {
      throw new ApiException(
        ErrorCodes.AI_OUTPUT_INVALID,
        'A IA não retornou uma explicação de precificação válida',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    this.assertNoMonetaryDivergence(input.deterministicValues, result.data);
    return { data: result.data, meta };
  }

  assertNoMonetaryDivergence(source: unknown, llmOutput: unknown): void {
    const allowed = extractDeterministicNumbers(source);
    const text = collectLlmOutputText(llmOutput);
    const divergences = findDivergentMoneyOrPercent(text, allowed);
    if (divergences.length > 0) {
      throw new ApiException(
        ErrorCodes.AI_VALUE_DIVERGENCE,
        'A IA divergiu dos valores determinísticos em R$ ou %',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { divergences },
      );
    }
  }
}
