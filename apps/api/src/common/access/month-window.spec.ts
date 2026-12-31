import { currentMonthWindowUtc, zonedCivilTimeToUtc } from '@saas-fiscal/shared';
import { describe, expect, it } from 'vitest';

describe('currentMonthWindowUtc (America/Sao_Paulo)', () => {
  it('calcula dezembro/2026 com offset -03:00', () => {
    const window = currentMonthWindowUtc(new Date('2026-12-15T12:00:00.000Z'));
    expect(window.competence).toBe('2026-12');
    expect(window.startUtc.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(window.endUtc.toISOString()).toBe('2027-01-01T03:00:00.000Z');
  });

  it('vira o mês no instante endUtc (CA-69.40)', () => {
    const endOfDec = new Date('2027-01-01T02:59:59.999Z');
    const startOfJan = new Date('2027-01-01T03:00:00.000Z');
    expect(currentMonthWindowUtc(endOfDec).competence).toBe('2026-12');
    expect(currentMonthWindowUtc(startOfJan).competence).toBe('2027-01');
  });

  it('zonedCivilTimeToUtc converte meia-noite de SP para UTC', () => {
    const utc = zonedCivilTimeToUtc({ year: 2026, month: 12, day: 1 });
    expect(utc.toISOString()).toBe('2026-12-01T03:00:00.000Z');
  });
});
