import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ErrorCodes,
  type CreateIntegrationRequest,
  type ListCaptureJobsQuery,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CryptoService } from '../../common/crypto/crypto.service';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { CaptureAdapterRegistry } from '../ingestion/adapters/capture-adapter.registry';
import type { CaptureProvider } from '../ingestion/adapters/xml-capture.adapter';
import type { CaptureSyncJobData } from './capture-sync.processor';

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly auditLog: AuditLogService,
    private readonly adapters: CaptureAdapterRegistry,
    @InjectQueue('capture-sync') private readonly captureQueue: Queue,
  ) {}

  async list(user: TenantAuthContext) {
    this.assertAdmin(user);
    const rows = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.integrationCredential.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: 'desc' },
      });
    });

    return {
      data: rows.map((row) => this.toPublic(row)),
    };
  }

  async create(
    user: TenantAuthContext,
    body: CreateIntegrationRequest,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertAdmin(user);

    if (body.clientId) {
      const client = await this.prisma.withTenant(user.tenantId, async (tx) => {
        return tx.client.findFirst({
          where: { id: body.clientId, tenantId: user.tenantId },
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
    }

    if (isCaptureProvider(body.provider)) {
      const adapter = this.adapters.get(body.provider);
      const test = await adapter.testConnection(body.credentials);
      if (!test.ok) {
        throw ApiException.validation(
          test.message ?? 'Falha ao validar credenciais do provedor',
        );
      }
    }

    const credentialsEnc = this.crypto.encrypt(JSON.stringify(body.credentials));
    const created = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.integrationCredential.create({
        data: {
          tenantId: user.tenantId,
          clientId: body.clientId ?? null,
          provider: body.provider,
          label: body.label,
          credentialsEnc,
          active: true,
        },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'INTEGRATION_CREATED',
      targetType: 'integration_credential',
      targetId: created.id,
      payloadJson: {
        provider: created.provider,
        label: created.label,
        clientId: created.clientId,
        // Nunca incluir credentials
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return this.toPublic(created);
  }

  async sync(
    user: TenantAuthContext,
    credentialId: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertAdmin(user);

    const credential = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.integrationCredential.findFirst({
        where: { id: credentialId, tenantId: user.tenantId },
      });
    });
    if (!credential) {
      throw new ApiException(
        ErrorCodes.INTEGRATION_NOT_FOUND,
        'Integração não encontrada',
        HttpStatus.NOT_FOUND,
      );
    }
    if (!credential.active) {
      throw new ApiException(
        ErrorCodes.INTEGRATION_INACTIVE,
        'Integração inativa',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!isCaptureProvider(credential.provider)) {
      throw ApiException.validation(
        'Somente provedores de captura de XML aceitam sync',
      );
    }

    const captureJobId = randomUUID();
    await this.prisma.withTenant(user.tenantId, async (tx) => {
      await tx.captureJob.create({
        data: {
          id: captureJobId,
          tenantId: user.tenantId,
          clientId: credential.clientId,
          credentialId: credential.id,
          status: 'QUEUED',
          cursorBefore: credential.lastNsu,
        },
      });
    });

    const job = await this.captureQueue.add(
      'sync',
      {
        tenantId: user.tenantId,
        captureJobId,
        credentialId: credential.id,
        clientId: credential.clientId,
      } satisfies CaptureSyncJobData,
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'CAPTURE_SYNC_QUEUED',
      targetType: 'capture_job',
      targetId: captureJobId,
      payloadJson: { jobId: String(job.id), credentialId: credential.id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      accepted: true,
      jobId: String(job.id),
      captureJobId,
    };
  }

  async retryCaptureJob(
    user: TenantAuthContext,
    captureJobId: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    // Impersonação DIAGNOSTIC_RETRY: TenantAuthGuard já restringe a rota.
    // Em sessão normal de escritório, mantém RBAC de admin.
    if (!user.impersonationId) {
      this.assertAdmin(user);
    } else if (user.impersonationMode !== 'DIAGNOSTIC_RETRY') {
      throw ApiException.forbidden(
        'Somente DIAGNOSTIC_RETRY pode reprocessar captura em impersonação',
        ErrorCodes.IMPERSONATION_READ_ONLY,
      );
    }

    const failed = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.captureJob.findFirst({
        where: {
          id: captureJobId,
          tenantId: user.tenantId,
          status: 'FAILED',
        },
      });
    });
    if (!failed) {
      throw new ApiException(
        ErrorCodes.CAPTURE_JOB_NOT_FOUND,
        'Job de captura FAILED não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    if (!failed.credentialId) {
      throw ApiException.validation(
        'Job de captura sem credencial associada',
      );
    }

    const credential = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.integrationCredential.findFirst({
        where: {
          id: failed.credentialId!,
          tenantId: user.tenantId,
        },
      });
    });
    if (!credential || !credential.active) {
      throw new ApiException(
        ErrorCodes.INTEGRATION_NOT_FOUND,
        'Integração associada não encontrada ou inativa',
        HttpStatus.NOT_FOUND,
      );
    }

    const newJobId = randomUUID();
    await this.prisma.withTenant(user.tenantId, async (tx) => {
      await tx.captureJob.create({
        data: {
          id: newJobId,
          tenantId: user.tenantId,
          clientId: credential.clientId,
          credentialId: credential.id,
          status: 'QUEUED',
          cursorBefore: failed.cursorBefore ?? credential.lastNsu,
        },
      });
    });

    const job = await this.captureQueue.add(
      'sync',
      {
        tenantId: user.tenantId,
        captureJobId: newJobId,
        credentialId: credential.id,
        clientId: credential.clientId,
      } satisfies CaptureSyncJobData,
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    await this.auditLog.append({
      actorType: user.impersonationId ? 'PLATFORM_USER' : 'TENANT_USER',
      actorId: user.platformUserId ?? user.userId,
      tenantId: user.tenantId,
      action: 'CAPTURE_JOB_DIAGNOSTIC_RETRY',
      targetType: 'capture_job',
      targetId: newJobId,
      payloadJson: {
        previousCaptureJobId: failed.id,
        jobId: String(job.id),
        credentialId: credential.id,
        impersonationId: user.impersonationId ?? null,
        impersonationMode: user.impersonationMode ?? null,
        // Nunca incluir credentials
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      usePlatformClient: Boolean(user.impersonationId),
    });

    return {
      accepted: true,
      jobId: String(job.id),
      captureJobId: newJobId,
      previousCaptureJobId: failed.id,
    };
  }

  async listCaptureJobs(user: TenantAuthContext, query: ListCaptureJobsQuery) {
    this.assertAdmin(user);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const where: Prisma.CaptureJobWhereInput = {
        tenantId: user.tenantId,
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.credentialId ? { credentialId: query.credentialId } : {}),
      };
      const [total, rows] = await Promise.all([
        tx.captureJob.count({ where }),
        tx.captureJob.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        data: rows.map((row) => ({
          id: row.id,
          clientId: row.clientId,
          credentialId: row.credentialId,
          status: row.status,
          cursorBefore: row.cursorBefore,
          cursorAfter: row.cursorAfter,
          docsFound: row.docsFound,
          docsImported: row.docsImported,
          errorMessage: row.errorMessage,
          startedAt: row.startedAt?.toISOString() ?? null,
          finishedAt: row.finishedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    });
  }

  private toPublic(row: {
    id: string;
    provider: string;
    label: string;
    clientId: string | null;
    lastNsu: string | null;
    active: boolean;
    lastSyncedAt: Date | null;
    lastError: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      provider: row.provider,
      label: row.label,
      clientId: row.clientId,
      lastNsu: row.lastNsu,
      active: row.active,
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      lastError: row.lastError,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      // credentialsEnc / secrets: nunca expostos
    };
  }

  private assertAdmin(user: TenantAuthContext): void {
    if (user.role !== 'TENANT_OWNER' && user.role !== 'FISCAL_ADMIN') {
      throw ApiException.forbidden(
        'Apenas TENANT_OWNER ou FISCAL_ADMIN gerenciam integrações',
      );
    }
  }
}

function isCaptureProvider(provider: string): provider is CaptureProvider {
  return (
    provider === 'SIEG' ||
    provider === 'QIVE' ||
    provider === 'FOCUS_NFE' ||
    provider === 'NUVEM_FISCAL'
  );
}
