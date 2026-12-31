import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Matriz #72 — quais workers BullMQ aplicam TenantAccessPolicy.
 * Captura bloqueia PAST_DUE/SUSPENDED/CANCELED-out/trial (ver capture-sync.processor.spec).
 * Ingestão e report-pdf completam trabalho já aceito na borda HTTP e hoje
 * NÃO revalidam resolveTenantAccess — lacuna listada no relatório do PR.
 */
function readSrc(relativeFromSrc: string): string {
  return readFileSync(join(process.cwd(), 'src', relativeFromSrc), 'utf8');
}

describe('#72 — cobertura TenantAccessPolicy nos workers BullMQ', () => {
  it('capture-sync.processor aplica resolveTenantAccess', () => {
    const src = readSrc('modules/integrations/capture-sync.processor.ts');
    expect(src).toContain('resolveTenantAccess');
    expect(src).toMatch(/accessLevel !== ['"]FULL['"]/);
  });

  it('xml-ingest.processor não aplica resolveTenantAccess (lacuna documentada)', () => {
    const src = readSrc('modules/ingestion/xml-ingest.processor.ts');
    expect(src).not.toContain('resolveTenantAccess');
  });

  it('report-pdf.processor não aplica resolveTenantAccess (lacuna documentada)', () => {
    const src = readSrc('modules/reports/report-pdf.processor.ts');
    expect(src).not.toContain('resolveTenantAccess');
  });

  it('rtc-audit.processor não aplica resolveTenantAccess (lacuna documentada)', () => {
    const src = readSrc('modules/ingestion/rtc-audit.processor.ts');
    expect(src).not.toContain('resolveTenantAccess');
  });
});
