import { describe, expect, it, vi } from 'vitest';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import {
  formatBrlPt,
  formatFiscalRuleLabel,
  ReportsService,
  toGeneratedByDto,
} from './reports.service';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER = '11111111-1111-4111-8111-111111111111';
const PLATFORM = '22222222-2222-4222-8222-222222222222';
const RULE = '33333333-3333-4333-8333-333333333333';
const CLIENT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REPORT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('toGeneratedByDto / formatFiscalRuleLabel', () => {
  it('usa nome e e-mail do tenant_user', () => {
    expect(
      toGeneratedByDto({ name: 'Carlos Lima', email: 'carlos@ex.com' }),
    ).toEqual({ name: 'Carlos Lima', email: 'carlos@ex.com' });
  });

  it('cai no e-mail quando o nome está vazio', () => {
    expect(toGeneratedByDto({ name: '  ', email: 'a@b.com' })).toEqual({
      name: null,
      email: 'a@b.com',
    });
  });

  it('marca Usuário removido quando não há tenant_user', () => {
    expect(toGeneratedByDto(null)).toEqual({
      name: 'Usuário removido',
      email: null,
    });
    expect(toGeneratedByDto(undefined)).toEqual({
      name: 'Usuário removido',
      email: null,
    });
  });

  it('marca Equipe de suporte para autor de plataforma/impersonação', () => {
    expect(
      toGeneratedByDto(null, { isPlatformSupport: true }),
    ).toEqual({ name: 'Equipe de suporte', email: null });
  });

  it('marca Usuário removido quando o registro existe sem nome/e-mail', () => {
    expect(toGeneratedByDto({ name: '', email: '  ' })).toEqual({
      name: 'Usuário removido',
      email: null,
    });
  });

  it('formata risco em BRL pt-BR', () => {
    expect(formatBrlPt(26)).toMatch(/R\$\s*26,00/);
    expect(formatBrlPt('26.00')).toMatch(/R\$\s*26,00/);
    expect(formatBrlPt(26)).not.toContain('26.00');
  });

  it('monta rótulo amigável da versão fiscal', () => {
    expect(
      formatFiscalRuleLabel({
        notes: 'Tabelas LC 214 — jan/2026',
        rtcRegularVersion: '1.0.0',
      }),
    ).toBe('Tabelas LC 214 — jan/2026');
    expect(
      formatFiscalRuleLabel({
        cclasstribDate: new Date('2026-01-15T00:00:00.000Z'),
        rtcRegularVersion: '1.2.0',
      }),
    ).toBe('Vigente desde 15/01/2026 · regime 1.2.0');
    expect(
      formatFiscalRuleLabel({
        notes: 'sync:boot',
        cclasstribDate: new Date('2026-01-01T00:00:00.000Z'),
        rtcRegularVersion: 'mock-1.0.0',
      }),
    ).toBe('Regras vigentes (atualização automática) · desde 01/01/2026');
    expect(
      formatFiscalRuleLabel({
        notes: 'sync:boot',
        rtcRegularVersion: 'mock-1.0.0',
      }),
    ).toBe('Regras vigentes (atualização automática)');
  });
});

describe('ReportsService.list — generatedBy via RLS', () => {
  it('resolve nome/e-mail em tenant_users, Equipe de suporte para platform_users e Usuário removido para id órfão', async () => {
    const prisma = {
      withTenant: vi.fn(),
    };
    const clientScope = { isAssigned: vi.fn(), resolveClientIds: vi.fn() };
    const storage = {} as never;
    const auditLog = {} as never;
    const rag = {} as never;
    const reportPdfQueue = {} as never;
    const ORPHAN = '99999999-9999-4999-8999-999999999999';
    const platformPrisma = {
      platformUser: {
        findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in
            .filter((id) => id === PLATFORM)
            .map((id) => ({ id })),
        ),
      },
    };

    const rows = [
      {
        id: REPORT,
        clientId: CLIENT,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF' as const,
        title: 'Relatório A',
        version: 1,
        deliveryStatus: 'GENERATED' as const,
        fiscalRuleVersionId: RULE,
        generatedBy: OWNER,
        createdAt: new Date('2026-12-30T12:00:00.000Z'),
      },
      {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        clientId: CLIENT,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF' as const,
        title: 'Relatório suporte',
        version: 1,
        deliveryStatus: 'GENERATED' as const,
        fiscalRuleVersionId: RULE,
        generatedBy: PLATFORM,
        createdAt: new Date('2026-12-30T13:00:00.000Z'),
      },
      {
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        clientId: CLIENT,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF' as const,
        title: 'Relatório órfão',
        version: 1,
        deliveryStatus: 'GENERATED' as const,
        fiscalRuleVersionId: RULE,
        generatedBy: ORPHAN,
        createdAt: new Date('2026-12-30T14:00:00.000Z'),
      },
    ];

    prisma.withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) => {
        const tx = {
          report: {
            count: vi.fn(async () => rows.length),
            findMany: vi.fn(async () => rows),
          },
          tenantUser: {
            findMany: vi.fn(async () => [
              {
                id: OWNER,
                name: 'Ana Contadora',
                email: 'ana@escritorio.com',
              },
            ]),
          },
          fiscalRuleVersion: {
            findMany: vi.fn(async () => [
              {
                id: RULE,
                notes: null,
                deployedAt: new Date('2026-01-01T00:00:00.000Z'),
                cclasstribDate: new Date('2026-01-01T00:00:00.000Z'),
                rtcRegularVersion: '1.0.0',
              },
            ]),
            findFirst: vi.fn(async () => ({
              id: RULE,
              rtcRegularVersion: '1.0.0',
              rtcSimplesVersion: '1.0.0',
              cclasstribDate: new Date('2026-01-01T00:00:00.000Z'),
              siscomexNcmDate: new Date('2026-01-01T00:00:00.000Z'),
              checksumSha256: 'abc',
              isActive: true,
              notes: null,
              deployedAt: new Date('2026-01-01T00:00:00.000Z'),
            })),
          },
        };
        return fn(tx);
      },
    );

    const service = new ReportsService(
      prisma as never,
      clientScope as never,
      storage,
      auditLog,
      rag,
      reportPdfQueue,
      platformPrisma as never,
    );

    const user: TenantAuthContext = {
      realm: 'tenant',
      userId: OWNER,
      tenantId: TENANT,
      role: 'TENANT_OWNER',
      email: 'ana@escritorio.com',
    };

    const result = await service.list(user, {
      page: 1,
      pageSize: 20,
    });

    expect(result.data[0]?.generatedBy).toEqual({
      name: 'Ana Contadora',
      email: 'ana@escritorio.com',
    });
    expect(result.data[1]?.generatedBy).toEqual({
      name: 'Equipe de suporte',
      email: null,
    });
    expect(result.data[2]?.generatedBy).toEqual({
      name: 'Usuário removido',
      email: null,
    });
    expect(result.data[0]?.fiscalRuleLabel).toContain('Vigente desde');
    expect(JSON.stringify(result.data)).not.toMatch(
      new RegExp(OWNER.slice(0, 8)),
    );
    expect(JSON.stringify(result.data)).not.toContain('@fiscospulse');
    expect(platformPrisma.platformUser.findMany).toHaveBeenCalled();
    expect(prisma.withTenant).toHaveBeenCalled();
  });
});
