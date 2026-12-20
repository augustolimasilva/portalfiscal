import { describe, expect, it } from 'vitest';

import {
  currentCompetence,
  formatBrl,
  formatCompetenceLabel,
  formatIsoDate,
  isValidCompetence,
  shiftCompetence,
} from './format';

describe('format fiscal helpers (#21)', () => {
  it('formata BRL em pt-BR', () => {
    expect(formatBrl('1234.56')).toMatch(/R\$\s*1\.234,56/);
    expect(formatBrl(0)).toMatch(/R\$\s*0,00/);
    expect(formatBrl(undefined)).toBe('—');
  });

  it('valida e desloca competência YYYY-MM', () => {
    expect(isValidCompetence('2026-12')).toBe(true);
    expect(isValidCompetence('2026-13')).toBe(false);
    expect(shiftCompetence('2026-01', -1)).toBe('2025-12');
    expect(shiftCompetence('2026-12', 1)).toBe('2027-01');
  });

  it('formata competência e datas ISO', () => {
    expect(formatCompetenceLabel('2026-12')).toMatch(/2026/);
    expect(formatIsoDate('2026-03-15')).toBe('15/03/2026');
    expect(currentCompetence(new Date('2026-05-10T12:00:00'))).toBe('2026-05');
  });
});
