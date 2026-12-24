import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiException } from '../../common/errors/api.exception';
import { IntegrationsService } from './integrations.service';

describe('IntegrationsService.retryCaptureJob (N3)', () => {
  const prisma = {
    withTenant: vi.fn(),
  };
  const crypto = {} as never;
  const auditLog = { append: vi.fn() };
  const adapters = {} as never;
  const captureQueue = { add: vi.fn() };

  let service: IntegrationsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new IntegrationsService(
      prisma as never,
      crypto,
      auditLog as never,
      adapters,
      captureQueue as never,
    );
  });

  it('rejeita 403 para TENANT_OWNER em sessão normal (sem impersonação)', async () => {
    await expect(
      service.retryCaptureJob(
        {
          realm: 'tenant',
          userId: 'u1',
          tenantId: 't1',
          role: 'TENANT_OWNER',
          email: 'owner@example.com',
        },
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      ),
    ).rejects.toBeInstanceOf(ApiException);

    try {
      await service.retryCaptureJob(
        {
          realm: 'tenant',
          userId: 'u1',
          tenantId: 't1',
          role: 'TENANT_OWNER',
          email: 'owner@example.com',
        },
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      );
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).getStatus()).toBe(403);
      expect((error as ApiException).code).toBe('IMPERSONATION_FORBIDDEN');
    }
    expect(prisma.withTenant).not.toHaveBeenCalled();
  });

  it('rejeita 403 para FISCAL_ADMIN em sessão normal', async () => {
    await expect(
      service.retryCaptureJob(
        {
          realm: 'tenant',
          userId: 'u2',
          tenantId: 't1',
          role: 'FISCAL_ADMIN',
          email: 'admin@example.com',
        },
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      ),
    ).rejects.toMatchObject({ code: 'IMPERSONATION_FORBIDDEN' });
  });

  it('rejeita READ_ONLY mesmo com impersonação', async () => {
    await expect(
      service.retryCaptureJob(
        {
          realm: 'tenant',
          userId: 'platform-1',
          tenantId: 't1',
          role: 'TENANT_OWNER',
          email: 'support@example.com',
          impersonationId: 'imp-1',
          impersonationMode: 'READ_ONLY',
          platformUserId: 'platform-1',
        },
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      ),
    ).rejects.toMatchObject({ code: 'IMPERSONATION_FORBIDDEN' });
  });

  it('aceita DIAGNOSTIC_RETRY e grava audit_logs sem credenciais', async () => {
    const failedId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    prisma.withTenant = vi.fn(async (_tenantId: string, fn: (tx: unknown) => unknown) => {
      const tx = {
        captureJob: {
          findFirst: vi.fn(async () => ({
            id: failedId,
            tenantId: 't1',
            credentialId: 'cred-1',
            cursorBefore: '10',
            status: 'FAILED',
          })),
          create: vi.fn(async () => ({})),
        },
        integrationCredential: {
          findFirst: vi.fn(async () => ({
            id: 'cred-1',
            tenantId: 't1',
            clientId: 'client-1',
            lastNsu: '10',
            active: true,
            credentialsEnc: 'nao-deve-vazar',
          })),
        },
      };
      return fn(tx);
    });
    captureQueue.add = vi.fn(async () => ({ id: 'bull-1' }));

    const result = await service.retryCaptureJob(
      {
        realm: 'tenant',
        userId: 'platform-1',
        tenantId: 't1',
        role: 'TENANT_OWNER',
        email: 'support@example.com',
        impersonationId: 'imp-1',
        impersonationMode: 'DIAGNOSTIC_RETRY',
        platformUserId: 'platform-1',
      },
      failedId,
    );

    expect(result.accepted).toBe(true);
    expect(auditLog.append).toHaveBeenCalledOnce();
    const payload = auditLog.append.mock.calls[0]?.[0] as {
      action: string;
      payloadJson: Record<string, unknown>;
    };
    expect(payload.action).toBe('CAPTURE_JOB_DIAGNOSTIC_RETRY');
    expect(JSON.stringify(payload.payloadJson)).not.toContain('nao-deve-vazar');
    expect(payload.payloadJson).not.toHaveProperty('credentialsEnc');
  });
});
