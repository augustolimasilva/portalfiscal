import { describe, expect, it } from 'vitest';

import { CatalogService } from './catalog.service';

describe('CatalogService persistência MANUAL_REVIEW', () => {
  it('B3: não grava CST/cClassTrib/base legal inventados no catálogo', async () => {
    let persisted: Record<string, unknown> | undefined;
    const prisma = {
      withTenant: async (
        _tenantId: string,
        fn: (tx: {
          client: { findFirst: () => Promise<null> };
          clientProductCatalog: {
            update: (args: { data: Record<string, unknown> }) => Promise<{
              id: string;
              status: string;
            }>;
          };
        }) => Promise<unknown>,
      ) =>
        fn({
          client: { findFirst: async () => null },
          clientProductCatalog: {
            update: async ({ data }) => {
              persisted = data;
              return { id: 'cat-1', status: String(data.status) };
            },
          },
        }),
    };
    const rag = {
      classify: async () => ({
        status: 'MANUAL_REVIEW' as const,
        suggestion: {
          chosenCst: '999',
          chosenCclasstrib: '999999',
          confidence: 12,
          legalBasisRef: 'ARTIGO INVENTADO',
          explanationPtBr: 'codigo inventado',
          needsManualReview: false,
        },
        cacheHit: false,
        credits: 1,
        llmCalls: 2,
        candidates: [],
        meta: {
          fiscalRuleVersionId: '11111111-1111-1111-1111-111111111111',
          rtcRegularVersion: 'mock',
          cclasstribDate: '2026-01-01',
          siscomexNcmDate: '2026-01-01',
          disclaimer: 'crc',
        },
      }),
    };

    const service = new CatalogService(
      prisma as never,
      {} as never,
      rag as never,
      {} as never,
      {} as never,
    );

    await service.classifyAndPersist(
      {
        tenantId: '22222222-2222-2222-2222-222222222222',
        userId: '44444444-4444-4444-4444-444444444444',
        role: 'TENANT_OWNER',
      },
      {
        id: 'cat-1',
        clientId: '33333333-3333-3333-3333-333333333333',
        ncm: '22030000',
        cfop: '5102',
        xProd: 'Cerveja',
        cst: null,
        cClassTrib: null,
      },
    );

    expect(persisted?.status).toBe('MANUAL_REVIEW');
    expect(persisted?.suggestedCst).toBeNull();
    expect(persisted?.suggestedCclasstrib).toBeNull();
    expect(persisted?.legalBasisRef).toBeNull();
    expect(persisted?.aiExplanation).toBeNull();
  });
});
