import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ErrorCodes,
  type PricingExplainRequest,
  type ReportExecutiveSummaryRequest,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RagPipelineService } from './rag/rag-pipeline.service';

@Injectable()
export class AiCopilotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly rag: RagPipelineService,
  ) {}

  async explainFinding(user: TenantAuthContext, findingId: string) {
    this.assertNotViewer(user, 'explicar achados');
    const finding = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.fiscalFinding.findFirst({
        where: { id: findingId, tenantId: user.tenantId },
      });
    });
    if (!finding) {
      throw new ApiException(
        ErrorCodes.FINDING_NOT_FOUND,
        'Achado fiscal não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.assertClientScope(user, finding.clientId);
    const client = await this.requireClient(user.tenantId, finding.clientId);
    const explained = await this.rag.explainFinding({
      tenantId: user.tenantId,
      clientId: finding.clientId,
      userId: user.userId,
      finding: {
        code: finding.code,
        title: finding.title,
        riskBrl: finding.riskBrl.toFixed(2),
        legalBasisRef: finding.legalBasisRef,
        legalBasisText: finding.legalBasisText,
        detailsJson: finding.detailsJson,
        competence: finding.competence,
      },
      piiContext: this.piiFromClient(client),
    });

    this.rag.assertNoMonetaryDivergence(
      {
        riskBrl: finding.riskBrl.toFixed(2),
        detailsJson: finding.detailsJson,
      },
      explained.data,
    );

    await this.prisma.withTenant(user.tenantId, async (tx) => {
      await tx.fiscalFinding.update({
        where: { id: finding.id },
        data: { aiExplanationJson: explained.data },
      });
    });

    return {
      findingId: finding.id,
      draft: explained.data,
      sent: false,
      meta: explained.meta,
    };
  }

  async executiveSummary(
    user: TenantAuthContext,
    reportId: string,
    body: ReportExecutiveSummaryRequest,
  ) {
    this.assertNotViewer(user, 'gerar resumo executivo');

    const report = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.report.findFirst({
        where: { id: reportId, tenantId: user.tenantId },
      });
    });

    let clientId = report?.clientId ?? body.clientId;
    let aggregates: unknown = body.aggregates;

    if (report) {
      clientId = report.clientId;
      const stored = report.metadataJson;
      aggregates =
        stored && typeof stored === 'object' && stored !== null
          ? stored
          : (body.aggregates ?? { competence: report.competence });
    } else if (!body.aggregates || !body.clientId) {
      throw new ApiException(
        ErrorCodes.REPORT_NOT_FOUND,
        'Relatório não encontrado; envie clientId e aggregates determinísticos',
        HttpStatus.NOT_FOUND,
      );
    }

    if (!clientId) {
      throw ApiException.validation('clientId é obrigatório');
    }
    await this.assertClientScope(user, clientId);
    const client = await this.requireClient(user.tenantId, clientId);

    const summary = await this.rag.executiveSummary({
      tenantId: user.tenantId,
      clientId,
      userId: user.userId,
      aggregates,
      piiContext: this.piiFromClient(client),
    });

    if (report) {
      await this.prisma.withTenant(user.tenantId, async (tx) => {
        await tx.report.update({
          where: { id: report.id },
          data: { aiSummaryText: JSON.stringify(summary.data) },
        });
      });
    }

    return {
      reportId,
      summary: summary.data,
      persisted: Boolean(report),
      meta: summary.meta,
    };
  }

  async explainPricing(
    user: TenantAuthContext,
    simulationId: string,
    body: PricingExplainRequest,
  ) {
    this.assertNotViewer(user, 'explicar precificação');

    const simulation = await this.prisma.withTenant(
      user.tenantId,
      async (tx) => {
        return tx.pricingSimulation.findFirst({
          where: { id: simulationId, tenantId: user.tenantId },
        });
      },
    );

    let clientId = simulation?.clientId ?? body.clientId;
    let deterministicValues: unknown = body.deterministicValues;

    if (simulation) {
      clientId = simulation.clientId;
      deterministicValues = simulation.resultJson;
    } else if (!body.deterministicValues || !body.clientId) {
      throw new ApiException(
        ErrorCodes.PRICING_SIMULATION_NOT_FOUND,
        'Simulação não encontrada; envie clientId e deterministicValues',
        HttpStatus.NOT_FOUND,
      );
    }

    if (!clientId) {
      throw ApiException.validation('clientId é obrigatório');
    }
    await this.assertClientScope(user, clientId);
    const client = await this.requireClient(user.tenantId, clientId);

    const explained = await this.rag.explainPricing({
      tenantId: user.tenantId,
      clientId,
      userId: user.userId,
      category: body.category,
      deterministicValues,
      piiContext: this.piiFromClient(client),
    });

    if (simulation) {
      await this.prisma.withTenant(user.tenantId, async (tx) => {
        await tx.pricingSimulation.update({
          where: { id: simulation.id },
          data: { aiExplanation: explained.data.categorySummaryPtBr },
        });
      });
    }

    return {
      simulationId,
      explanation: explained.data,
      persisted: Boolean(simulation),
      meta: explained.meta,
    };
  }

  private assertNotViewer(user: TenantAuthContext, action: string): void {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden(`VIEWER não pode ${action}`);
    }
  }

  private async assertClientScope(
    user: TenantAuthContext,
    clientId: string,
  ): Promise<void> {
    if (user.role !== 'FISCAL_ANALYST') return;
    const allowed = await this.clientScope.isAssigned(user, clientId);
    if (!allowed) {
      throw ApiException.forbidden(
        'Cliente fora da carteira atribuída ao analista',
        ErrorCodes.CLIENT_NOT_ASSIGNED,
      );
    }
  }

  private async requireClient(tenantId: string, clientId: string) {
    const client = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.client.findFirst({
        where: { id: clientId, tenantId },
      });
    });
    if (!client) {
      throw new ApiException(
        ErrorCodes.CLIENT_NOT_FOUND,
        'Estabelecimento não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    return client;
  }

  private piiFromClient(client: {
    razaoSocial: string;
    nomeFantasia: string | null;
    contactName: string | null;
    contactEmail: string | null;
    contactWhatsapp: string | null;
    cnpj: string;
  }) {
    return {
      companyNames: [client.razaoSocial, client.nomeFantasia ?? ''].filter(
        (value) => value.length > 0,
      ),
      personNames: client.contactName ? [client.contactName] : [],
    };
  }
}
