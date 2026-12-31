import { ErrorCodes } from '@saas-fiscal/shared';
import { describe, expect, it } from 'vitest';

import {
  decideWorkerWriteAccess,
  isAdminBatchReprocessJob,
} from './worker-tenant-access';

describe('worker-tenant-access helpers (#72)', () => {
  it('ACTIVE / TRIAL vigente / CANCELED no período → FULL', () => {
    expect(
      decideWorkerWriteAccess({
        status: 'ACTIVE',
        trialEndsAt: null,
        canceledPeriodEnd: null,
      }).allow,
    ).toBe(true);
    expect(
      decideWorkerWriteAccess({
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 60_000),
        canceledPeriodEnd: null,
      }).allow,
    ).toBe(true);
    expect(
      decideWorkerWriteAccess({
        status: 'CANCELED',
        trialEndsAt: null,
        canceledPeriodEnd: new Date(Date.now() + 60_000),
      }).allow,
    ).toBe(true);
  });

  it('PAST_DUE e trial vencido → TENANT_PAST_DUE', () => {
    const past = decideWorkerWriteAccess({
      status: 'PAST_DUE',
      trialEndsAt: null,
      canceledPeriodEnd: null,
    });
    expect(past.allow).toBe(false);
    if (!past.allow) {
      expect(past.accessLevel).toBe('READ_ONLY');
      expect(past.code).toBe(ErrorCodes.TENANT_PAST_DUE);
    }
    const trial = decideWorkerWriteAccess({
      status: 'TRIAL',
      trialEndsAt: new Date(Date.now() - 1),
      canceledPeriodEnd: null,
    });
    expect(trial.allow).toBe(false);
    if (!trial.allow) {
      expect(trial.code).toBe(ErrorCodes.TENANT_PAST_DUE);
    }
  });

  it('SUSPENDED e CANCELED fora do período → TENANT_ACCESS_DENIED', () => {
    const suspended = decideWorkerWriteAccess({
      status: 'SUSPENDED',
      trialEndsAt: null,
      canceledPeriodEnd: null,
    });
    expect(suspended.allow).toBe(false);
    if (!suspended.allow) {
      expect(suspended.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);
    }
    const canceled = decideWorkerWriteAccess({
      status: 'CANCELED',
      trialEndsAt: null,
      canceledPeriodEnd: new Date(Date.now() - 1),
    });
    expect(canceled.allow).toBe(false);
    if (!canceled.allow) {
      expect(canceled.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);
    }
  });

  it('isAdminBatchReprocessJob exige reprocessCount numérico', () => {
    expect(isAdminBatchReprocessJob({})).toBe(false);
    expect(isAdminBatchReprocessJob({ reprocessCount: null })).toBe(false);
    expect(isAdminBatchReprocessJob({ reprocessCount: 1 })).toBe(true);
    expect(isAdminBatchReprocessJob({ reprocessCount: 0 })).toBe(true);
  });
});
