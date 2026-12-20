import {
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@saas-fiscal/database';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { FiscalEngineService } from './fiscal-engine.service';
import type { CatalogRow } from './fiscal-engine.types';

/**
 * Sync em 3 camadas das tabelas fiscais.
 * Escritas SEMPRE via PlatformPrismaService (platform_user).
 * Nunca injetar este serviço em rotas de negócio /api/* do tenant
 * de forma que PlatformPrisma vaze — o sync roda em boot/cron interno.
 */
@Injectable()
export class FiscalCatalogSyncService implements OnModuleInit {
  private readonly logger = new Logger(FiscalCatalogSyncService.name);
  private syncing = false;

  constructor(
    private readonly engine: FiscalEngineService,
    private readonly platformPrisma: PlatformPrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Boot sync — não bloqueia o boot se falhar (sidecar ausente).
    try {
      await this.syncIfNeeded('boot');
    } catch (error) {
      this.logger.warn(
        `Sync fiscal no boot falhou: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async dailySync(): Promise<void> {
    try {
      await this.syncIfNeeded('cron');
    } catch (error) {
      this.logger.error(
        `Sync fiscal diário falhou: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Camadas 1+2: consulta versão, compara checksum, promove atomicamente.
   */
  async syncIfNeeded(trigger: 'boot' | 'cron' | 'manual'): Promise<{
    synced: boolean;
    fiscalRuleVersionId: string | null;
  }> {
    if (this.syncing) {
      return { synced: false, fiscalRuleVersionId: null };
    }
    this.syncing = true;
    try {
      const version = await this.engine.getVersion();
      const active = await this.platformPrisma.fiscalRuleVersion.findFirst({
        where: { isActive: true },
        orderBy: { deployedAt: 'desc' },
      });

      if (active && active.checksumSha256 === version.checksumSha256) {
        this.logger.log(
          `Sync ${trigger}: checksum inalterado (${version.checksumSha256.slice(0, 12)}…)`,
        );
        return { synced: false, fiscalRuleVersionId: active.id };
      }

      const tables = await this.engine.fetchCatalogTables();
      const integrity =
        tables.ncm.length > 0 &&
        tables.cst.length > 0 &&
        tables.cclasstrib.length > 0 &&
        tables.legalBasis.length > 0;

      if (!integrity) {
        throw new Error(
          'Integridade mínima falhou: alguma tabela oficial veio vazia',
        );
      }

      const dataVersao = new Date(`${version.dataVersaoDb}T00:00:00.000Z`);

      const created = await this.platformPrisma.$transaction(async (tx) => {
        const createdVersion = await tx.fiscalRuleVersion.create({
          data: {
            rtcRegularVersion: version.versaoApp,
            rtcSimplesVersion: version.versaoDb,
            cclasstribDate: dataVersao,
            siscomexNcmDate: dataVersao,
            checksumSha256: version.checksumSha256,
            isActive: false,
            notes: `sync:${trigger}`,
          },
        });

        await this.insertCatalog(tx, createdVersion.id, 'NCM', tables.ncm);
        await this.insertCatalog(tx, createdVersion.id, 'CST', tables.cst);
        await this.insertCatalog(
          tx,
          createdVersion.id,
          'CCLASSTRIB',
          tables.cclasstrib,
        );
        await this.insertCatalog(
          tx,
          createdVersion.id,
          'LEGAL_BASIS',
          tables.legalBasis,
        );

        // Desativa anteriores e promove a nova na mesma transação.
        await tx.fiscalRuleVersion.updateMany({
          where: { isActive: true },
          data: { isActive: false },
        });
        await tx.fiscalRuleVersion.update({
          where: { id: createdVersion.id },
          data: { isActive: true },
        });

        return createdVersion;
      });

      await this.auditLog.append({
        actorType: 'SYSTEM',
        actorId: 'fiscal-catalog-sync',
        action: 'FISCAL_RULE_VERSION_PROMOTED',
        targetType: 'fiscal_rule_version',
        targetId: created.id,
        payloadJson: {
          trigger,
          checksumSha256: version.checksumSha256,
          rtcRegularVersion: version.versaoApp,
        },
        usePlatformClient: true,
      });

      this.logger.log(
        `Sync ${trigger}: versão ${created.id} promovida (${version.versaoApp})`,
      );
      return { synced: true, fiscalRuleVersionId: created.id };
    } finally {
      this.syncing = false;
    }
  }

  /**
   * Camada 3: hotfix manual auditado (serviço interno; endpoint admin = Sprint 5).
   */
  async applyManualOverride(input: {
    actorId: string;
    tableKind: 'NCM' | 'CST' | 'CCLASSTRIB' | 'LEGAL_BASIS';
    code: string;
    description: string;
    legalBasisRef?: string;
    legalBasisText?: string;
    parentCode?: string;
    reason: string;
  }): Promise<{ id: string }> {
    const active = await this.platformPrisma.fiscalRuleVersion.findFirst({
      where: { isActive: true },
      orderBy: { deployedAt: 'desc' },
    });
    if (!active) {
      throw new Error('Nenhuma fiscal_rule_version ativa para override');
    }

    const row = await this.platformPrisma.fiscalCatalogTable.upsert({
      where: {
        fiscalRuleVersionId_tableKind_code: {
          fiscalRuleVersionId: active.id,
          tableKind: input.tableKind,
          code: input.code,
        },
      },
      create: {
        fiscalRuleVersionId: active.id,
        tableKind: input.tableKind,
        code: input.code,
        parentCode: input.parentCode,
        description: input.description,
        legalBasisRef: input.legalBasisRef,
        legalBasisText: input.legalBasisText,
        effectiveFrom: new Date(),
        isManualOverride: true,
        metadataJson: { reason: input.reason },
      },
      update: {
        description: input.description,
        legalBasisRef: input.legalBasisRef,
        legalBasisText: input.legalBasisText,
        parentCode: input.parentCode,
        isManualOverride: true,
        metadataJson: { reason: input.reason },
      },
    });

    await this.auditLog.append({
      actorType: 'PLATFORM_USER',
      actorId: input.actorId,
      action: 'FISCAL_CATALOG_MANUAL_OVERRIDE',
      targetType: 'fiscal_catalog_table',
      targetId: row.id,
      payloadJson: {
        tableKind: input.tableKind,
        code: input.code,
        reason: input.reason,
        fiscalRuleVersionId: active.id,
      },
      usePlatformClient: true,
    });

    return { id: row.id };
  }

  async getActiveVersionMeta(): Promise<{
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    cclasstribDate: string;
    siscomexNcmDate: string;
  } | null> {
    const active = await this.platformPrisma.fiscalRuleVersion.findFirst({
      where: { isActive: true },
      orderBy: { deployedAt: 'desc' },
    });
    if (!active) return null;
    return {
      fiscalRuleVersionId: active.id,
      rtcRegularVersion: active.rtcRegularVersion,
      cclasstribDate: active.cclasstribDate.toISOString().slice(0, 10),
      siscomexNcmDate: active.siscomexNcmDate.toISOString().slice(0, 10),
    };
  }

  private async insertCatalog(
    tx: Prisma.TransactionClient,
    versionId: string,
    tableKind: string,
    rows: CatalogRow[],
  ): Promise<void> {
    if (rows.length === 0) return;
    // createMany em lotes para não estourar parâmetros.
    const chunkSize = 500;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      await tx.fiscalCatalogTable.createMany({
        data: chunk.map((row) => ({
          fiscalRuleVersionId: versionId,
          tableKind,
          code: row.code,
          parentCode: row.parentCode ?? null,
          description: row.description,
          legalBasisRef: row.legalBasisRef ?? null,
          legalBasisText: row.legalBasisText ?? null,
          effectiveFrom: new Date(`${row.effectiveFrom}T00:00:00.000Z`),
          effectiveTo: row.effectiveTo
            ? new Date(`${row.effectiveTo}T00:00:00.000Z`)
            : null,
          isManualOverride: false,
          metadataJson: (row.metadataJson ?? {}) as Prisma.InputJsonValue,
        })),
        skipDuplicates: true,
      });
    }
  }
}
