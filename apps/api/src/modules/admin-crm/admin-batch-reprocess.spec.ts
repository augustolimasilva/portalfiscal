import { describe, expect, it } from 'vitest';

import {
  BATCH_STUCK_THRESHOLD_MS,
  evaluateBatchReprocessEligibility,
  resolveIngestSourceFromArchiveKey,
} from './admin-batch-reprocess';

describe('evaluateBatchReprocessEligibility', () => {
  const now = new Date('2026-12-31T12:00:00.000Z');

  it('permite FAILED e PARTIAL_ERROR com arquivo', () => {
    expect(
      evaluateBatchReprocessEligibility({
        status: 'FAILED',
        updatedAt: now,
        r2ArchiveKey: 'a/b/archive.zip',
        now,
      }),
    ).toEqual({ ok: true });
    expect(
      evaluateBatchReprocessEligibility({
        status: 'PARTIAL_ERROR',
        updatedAt: now,
        r2ArchiveKey: 'a/b/archive.zip',
        now,
      }),
    ).toEqual({ ok: true });
  });

  it('permite QUEUED/PROCESSING travados (>30min)', () => {
    const stuck = new Date(now.getTime() - BATCH_STUCK_THRESHOLD_MS - 1);
    expect(
      evaluateBatchReprocessEligibility({
        status: 'PROCESSING',
        updatedAt: stuck,
        r2ArchiveKey: 'a/b/archive.zip',
        now,
      }),
    ).toEqual({ ok: true });
  });

  it('rejeita QUEUED/PROCESSING recentes', () => {
    const recent = new Date(now.getTime() - 60_000);
    expect(
      evaluateBatchReprocessEligibility({
        status: 'QUEUED',
        updatedAt: recent,
        r2ArchiveKey: 'a/b/archive.zip',
        now,
      }),
    ).toEqual({ ok: false, reason: 'NOT_ELIGIBLE' });
  });

  it('rejeita COMPLETED', () => {
    expect(
      evaluateBatchReprocessEligibility({
        status: 'COMPLETED',
        updatedAt: now,
        r2ArchiveKey: 'a/b/archive.zip',
        now,
      }),
    ).toEqual({ ok: false, reason: 'NOT_ELIGIBLE' });
  });

  it('rejeita sem arquivo', () => {
    expect(
      evaluateBatchReprocessEligibility({
        status: 'FAILED',
        updatedAt: now,
        r2ArchiveKey: null,
        now,
      }),
    ).toEqual({ ok: false, reason: 'NO_ARCHIVE' });
  });
});

describe('resolveIngestSourceFromArchiveKey', () => {
  it('detecta xml vs zip pela extensão', () => {
    expect(resolveIngestSourceFromArchiveKey('t/c/a/archive.xml')).toBe(
      'UPLOAD_XML',
    );
    expect(resolveIngestSourceFromArchiveKey('t/c/a/archive.zip')).toBe(
      'UPLOAD_ZIP',
    );
  });
});
