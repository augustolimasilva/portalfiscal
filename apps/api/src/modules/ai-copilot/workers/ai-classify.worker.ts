import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { PrismaService } from '../../../common/prisma/prisma.service';
import { CatalogService, type AiClassifyJobData } from '../catalog.service';

@Processor('ai-classify', {
  concurrency: 4,
  lockDuration: 30_000,
})
export class AiClassifyWorker extends WorkerHost {
  private readonly logger = new Logger(AiClassifyWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
  ) {
    super();
  }

  async process(job: Job<AiClassifyJobData>): Promise<void> {
    const { tenantId, userId, clientId, catalogIds, competence } = job.data;
    for (const catalogId of catalogIds) {
      const row = await this.prisma.withTenant(tenantId, async (tx) => {
        return tx.clientProductCatalog.findFirst({
          where: { id: catalogId, tenantId, clientId },
        });
      });
      if (!row) {
        this.logger.warn(`Catálogo ${catalogId} ausente no lote de IA`);
        continue;
      }
      try {
        await this.catalog.classifyAndPersist(
          { tenantId, userId, role: 'FISCAL_ADMIN' },
          {
            id: row.id,
            clientId: row.clientId,
            ncm: row.ncm,
            cfop: row.cfopDefault ?? '5102',
            xProd: row.sampleDescription,
            cst: row.suggestedCst,
            cClassTrib: row.suggestedCclasstrib,
          },
          competence,
        );
      } catch (error) {
        this.logger.error(
          `Falha ao classificar ${catalogId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        throw error;
      }
    }
  }
}
