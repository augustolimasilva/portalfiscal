import { HttpStatus } from '@nestjs/common';
import { CRC_DISCLAIMER, ErrorCodes } from '@saas-fiscal/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ReportsService } from './reports.service';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REPORT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CLIENT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const PLATFORM_ID = '22222222-2222-4222-8222-222222222222';
const RULE_ID = '33333333-3333-4333-8333-333333333333';
const R2_KEY = `${TENANT_A}/${CLIENT_ID}/2026-12/reports/${REPORT_ID}.pdf`;

function baseReport(
  overrides: Partial<{
    deliveryStatus:
      | 'QUEUED'
      | 'GENERATED'
      | 'DOWNLOADED'
      | 'SENT_WHATSAPP'
      | 'SENT_EMAIL';
    tenantId: string;
    r2FileKey: string;
  }> = {},
) {
  return {
    id: REPORT_ID,
    tenantId: overrides.tenantId ?? TENANT_A,
    clientId: CLIENT_ID,
    competence: '2026-12',
    type: 'APURACAO_ASSISTIDA_PDF',
    title: 'Relatório',
    r2FileKey: overrides.r2FileKey ?? R2_KEY,
    aiSummaryText: null,
    fiscalRuleVersionId: RULE_ID,
    generatedBy: OWNER_ID,
    deliveryStatus: overrides.deliveryStatus ?? 'GENERATED',
    version: 1,
    metadataJson: {},
    createdAt: new Date('2026-12-30T12:00:00.000Z'),
  };
}

function tenantUser(
  role: TenantAuthContext['role'],
  overrides: Partial<TenantAuthContext> = {},
): TenantAuthContext {
  return {
    realm: 'tenant',
    userId: OWNER_ID,
    tenantId: TENANT_A,
    role,
    email: `${role.toLowerCase()}@example.com`,
    ...overrides,
  };
}

function impersonation(
  mode: 'READ_ONLY' | 'DIAGNOSTIC_RETRY',
): TenantAuthContext {
  return tenantUser('TENANT_OWNER', {
    userId: PLATFORM_ID,
    impersonationId: 'imp-session-1',
    impersonationMode: mode,
    platformUserId: PLATFORM_ID,
    platformUserName: 'Support',
  });
}

describe('ReportsService.download (#50 + #66)', () => {
  const prisma = {
    withTenant: vi.fn(),
  };
  const clientScope = {
    isAssigned: vi.fn(),
  };
  const storage = {
    objectExists: vi.fn(),
    getPresignedDownloadUrl: vi.fn(),
  };
  const auditLog = {
    append: vi.fn(),
  };
  const rag = {} as never;
  const reportPdfQueue = {} as never;

  let service: ReportsService;
  let updateMany: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    updateMany = vi.fn(async () => ({ count: 1 }));
    storage.objectExists.mockResolvedValue(true);
    storage.getPresignedDownloadUrl.mockResolvedValue({
      url: 'https://storage.example/signed',
      expiresInSeconds: 300,
    });
    auditLog.append.mockResolvedValue(undefined);
    clientScope.isAssigned.mockResolvedValue(true);

    prisma.withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) => {
        const tx = {
          report: {
            findFirst: vi.fn(async () => baseReport()),
            updateMany,
          },
        };
        return fn(tx);
      },
    );

    service = new ReportsService(
      prisma as never,
      clientScope as never,
      storage as never,
      auditLog as never,
      rag,
      reportPdfQueue,
      {
        platformUser: { findMany: vi.fn(async () => []) },
      } as never,
    );
  });

  async function seedReport(
    report: ReturnType<typeof baseReport>,
  ): Promise<void> {
    prisma.withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) => {
        const tx = {
          report: {
            findFirst: vi.fn(async () =>
              report.tenantId === _tenantId ? report : null,
            ),
            updateMany,
          },
        };
        return fn(tx);
      },
    );
  }

  it('CA-50.1 — Dono baixa GENERATED → DOWNLOADED + auditoria TENANT_USER', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    const result = await service.download(tenantUser('TENANT_OWNER'), REPORT_ID);

    expect(result.url).toBe('https://storage.example/signed');
    expect(result.meta.disclaimer).toBe(CRC_DISCLAIMER);
    expect(result.meta.fiscalRuleVersionId).toBe(RULE_ID);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: REPORT_ID,
        tenantId: TENANT_A,
        deliveryStatus: 'GENERATED',
      },
      data: { deliveryStatus: 'DOWNLOADED' },
    });
    expect(auditLog.append).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: 'TENANT_USER',
        actorId: OWNER_ID,
        action: 'REPORT_DOWNLOADED',
        usePlatformClient: false,
      }),
    );
  });

  it('CA-50.2 — FISCAL_ADMIN promove GENERATED → DOWNLOADED', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    await service.download(tenantUser('FISCAL_ADMIN'), REPORT_ID);
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it('CA-50.3 — FISCAL_ANALYST na carteira promove GENERATED → DOWNLOADED', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    await service.download(tenantUser('FISCAL_ANALYST'), REPORT_ID);
    expect(clientScope.isAssigned).toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it('CA-50.4 — download repetido de DOWNLOADED não muda status, mas audita', async () => {
    await seedReport(baseReport({ deliveryStatus: 'DOWNLOADED' }));
    await service.download(tenantUser('TENANT_OWNER'), REPORT_ID);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deliveryStatus: 'GENERATED' }),
      }),
    );
    expect(auditLog.append).toHaveBeenCalledOnce();
  });

  it('CA-50.5 — SENT_WHATSAPP permanece', async () => {
    await seedReport(baseReport({ deliveryStatus: 'SENT_WHATSAPP' }));
    const result = await service.download(tenantUser('TENANT_OWNER'), REPORT_ID);
    expect(result.url).toBeTruthy();
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deliveryStatus: 'GENERATED' }),
      }),
    );
  });

  it('CA-50.6 — SENT_EMAIL permanece', async () => {
    await seedReport(baseReport({ deliveryStatus: 'SENT_EMAIL' }));
    await service.download(tenantUser('TENANT_OWNER'), REPORT_ID);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deliveryStatus: 'GENERATED' }),
      }),
    );
  });

  it('CA-50.7 — QUEUED → 409 REPORT_NOT_READY sem URL/auditoria/update', async () => {
    await seedReport(baseReport({ deliveryStatus: 'QUEUED' }));
    try {
      await service.download(tenantUser('TENANT_OWNER'), REPORT_ID);
      expect.unreachable('deveria lançar REPORT_NOT_READY');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).code).toBe(ErrorCodes.REPORT_NOT_READY);
      expect((error as ApiException).getStatus()).toBe(HttpStatus.CONFLICT);
    }
    expect(storage.objectExists).not.toHaveBeenCalled();
    expect(storage.getPresignedDownloadUrl).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-50.8 — VIEWER não altera status em qualquer deliveryStatus', async () => {
    for (const status of [
      'GENERATED',
      'DOWNLOADED',
      'SENT_WHATSAPP',
      'SENT_EMAIL',
    ] as const) {
      vi.clearAllMocks();
      storage.objectExists.mockResolvedValue(true);
      storage.getPresignedDownloadUrl.mockResolvedValue({
        url: 'https://storage.example/signed',
        expiresInSeconds: 300,
      });
      await seedReport(baseReport({ deliveryStatus: status }));
      const result = await service.download(tenantUser('VIEWER'), REPORT_ID);
      expect(result.url).toBeTruthy();
      expect(updateMany).not.toHaveBeenCalled();
      expect(auditLog.append).toHaveBeenCalledWith(
        expect.objectContaining({
          actorType: 'TENANT_USER',
          actorId: OWNER_ID,
        }),
      );
    }
  });

  it('CA-50.9 — VIEWER com QUEUED → 409', async () => {
    await seedReport(baseReport({ deliveryStatus: 'QUEUED' }));
    await expect(
      service.download(tenantUser('VIEWER'), REPORT_ID),
    ).rejects.toMatchObject({ code: ErrorCodes.REPORT_NOT_READY });
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-50.10 — tenant B → REPORT_NOT_FOUND', async () => {
    await seedReport(baseReport({ tenantId: TENANT_A }));
    await expect(
      service.download(
        tenantUser('TENANT_OWNER', { tenantId: TENANT_B, userId: 'u-b' }),
        REPORT_ID,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.REPORT_NOT_FOUND });
    expect(updateMany).not.toHaveBeenCalled();
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-50.14 — analista fora da carteira → CLIENT_NOT_ASSIGNED', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    clientScope.isAssigned.mockResolvedValue(false);
    await expect(
      service.download(tenantUser('FISCAL_ANALYST'), REPORT_ID),
    ).rejects.toMatchObject({ code: ErrorCodes.CLIENT_NOT_ASSIGNED });
    expect(updateMany).not.toHaveBeenCalled();
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-50.24 — arquivo ausente → 409 REPORT_NOT_READY sem jargão storage', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    storage.objectExists.mockResolvedValue(false);
    try {
      await service.download(tenantUser('TENANT_OWNER'), REPORT_ID);
      expect.unreachable('deveria lançar REPORT_NOT_READY');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).code).toBe(ErrorCodes.REPORT_NOT_READY);
      expect((error as ApiException).message).toMatch(
        /ainda não está disponível/i,
      );
      expect((error as ApiException).message.toLowerCase()).not.toContain(
        'storage',
      );
    }
    expect(storage.getPresignedDownloadUrl).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-50.25 — falha na geração (continua QUEUED) → 409', async () => {
    await seedReport(baseReport({ deliveryStatus: 'QUEUED' }));
    await expect(
      service.download(tenantUser('TENANT_OWNER'), REPORT_ID),
    ).rejects.toMatchObject({ code: ErrorCodes.REPORT_NOT_READY });
  });

  it('CA-50.27 — falha ao assinar URL → STORAGE_ERROR, sem auditoria', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    storage.getPresignedDownloadUrl.mockRejectedValue(
      new ApiException(
        ErrorCodes.STORAGE_ERROR,
        'Falha ao gerar URL pré-assinada',
        HttpStatus.BAD_GATEWAY,
      ),
    );
    await expect(
      service.download(tenantUser('TENANT_OWNER'), REPORT_ID),
    ).rejects.toMatchObject({ code: ErrorCodes.STORAGE_ERROR });
    expect(updateMany).not.toHaveBeenCalled();
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('falha ao conferir existência → STORAGE_ERROR (default PMO)', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    storage.objectExists.mockRejectedValue(
      new ApiException(
        ErrorCodes.STORAGE_ERROR,
        'Falha ao conferir objeto no storage',
        HttpStatus.BAD_GATEWAY,
      ),
    );
    await expect(
      service.download(tenantUser('TENANT_OWNER'), REPORT_ID),
    ).rejects.toMatchObject({ code: ErrorCodes.STORAGE_ERROR });
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-66.1 — READ_ONLY baixa sem alterar status', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    const result = await service.download(impersonation('READ_ONLY'), REPORT_ID);
    expect(result.url).toBeTruthy();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('CA-66.2 — DIAGNOSTIC_RETRY baixa sem alterar status', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    await service.download(impersonation('DIAGNOSTIC_RETRY'), REPORT_ID);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('CA-66.3 — impersonação preserva SENT_* e DOWNLOADED', async () => {
    for (const status of [
      'DOWNLOADED',
      'SENT_WHATSAPP',
      'SENT_EMAIL',
    ] as const) {
      vi.clearAllMocks();
      storage.objectExists.mockResolvedValue(true);
      storage.getPresignedDownloadUrl.mockResolvedValue({
        url: 'https://storage.example/signed',
        expiresInSeconds: 300,
      });
      await seedReport(baseReport({ deliveryStatus: status }));
      await service.download(impersonation('READ_ONLY'), REPORT_ID);
      expect(updateMany).not.toHaveBeenCalled();
    }
  });

  it('CA-66.4 — auditoria PLATFORM_USER + impersonationId', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    await service.download(impersonation('READ_ONLY'), REPORT_ID);
    expect(auditLog.append).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: 'PLATFORM_USER',
        actorId: PLATFORM_ID,
        usePlatformClient: true,
        payloadJson: expect.objectContaining({
          impersonationId: 'imp-session-1',
          impersonationMode: 'READ_ONLY',
        }),
      }),
    );
  });

  it('CA-66.5 — nunca TENANT_USER com id de plataforma', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    await service.download(impersonation('DIAGNOSTIC_RETRY'), REPORT_ID);
    const call = auditLog.append.mock.calls[0]?.[0] as {
      actorType: string;
      actorId: string;
    };
    expect(call.actorType).toBe('PLATFORM_USER');
    expect(call.actorId).toBe(PLATFORM_ID);
    expect(call.actorType).not.toBe('TENANT_USER');
  });

  it('CA-66.6 — QUEUED em impersonação → 409 sem auditoria', async () => {
    await seedReport(baseReport({ deliveryStatus: 'QUEUED' }));
    await expect(
      service.download(impersonation('READ_ONLY'), REPORT_ID),
    ).rejects.toMatchObject({ code: ErrorCodes.REPORT_NOT_READY });
    expect(auditLog.append).not.toHaveBeenCalled();
  });

  it('CA-66.7 — outro tenant em impersonação → 404', async () => {
    await seedReport(baseReport({ tenantId: TENANT_A }));
    await expect(
      service.download(
        {
          ...impersonation('READ_ONLY'),
          tenantId: TENANT_B,
        },
        REPORT_ID,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.REPORT_NOT_FOUND });
  });

  it('CA-66.11 — role TENANT_OWNER no contexto de impersonação não promove status', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    const ctx = impersonation('READ_ONLY');
    expect(ctx.role).toBe('TENANT_OWNER');
    await service.download(ctx, REPORT_ID);
    expect(updateMany).not.toHaveBeenCalled();
    expect(auditLog.append).toHaveBeenCalledWith(
      expect.objectContaining({ actorType: 'PLATFORM_USER' }),
    );
  });

  it('CA-50.21 — dois downloads concorrentes de GENERATED usam update condicional', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    const userA = tenantUser('TENANT_OWNER', { userId: 'user-a' });
    const userB = tenantUser('FISCAL_ADMIN', { userId: 'user-b' });
    const [a, b] = await Promise.all([
      service.download(userA, REPORT_ID),
      service.download(userB, REPORT_ID),
    ]);
    expect(a.url).toBeTruthy();
    expect(b.url).toBeTruthy();
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(auditLog.append).toHaveBeenCalledTimes(2);
  });

  it('CA-50.23 — VIEWER/impersonação concorrentes com Dono: só o Dono atualiza', async () => {
    await seedReport(baseReport({ deliveryStatus: 'GENERATED' }));
    await Promise.all([
      service.download(tenantUser('TENANT_OWNER'), REPORT_ID),
      service.download(tenantUser('VIEWER', { userId: 'viewer-1' }), REPORT_ID),
      service.download(impersonation('READ_ONLY'), REPORT_ID),
    ]);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(auditLog.append).toHaveBeenCalledTimes(3);
  });
});
