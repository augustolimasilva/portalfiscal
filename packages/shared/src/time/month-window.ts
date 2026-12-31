/** Fuso da virada do mês de cobrança/cotas (CA-69.40). */
export const BILLING_TIME_ZONE = 'America/Sao_Paulo';

export type MonthWindowUtc = {
  startUtc: Date;
  endUtc: Date;
  /** Competência `YYYY-MM` no fuso de cobrança. */
  competence: string;
};

function zonedParts(
  date: Date,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((p) => p.type === type)?.value;
    if (!value) {
      throw new Error(`Intl part ${type} ausente para ${timeZone}`);
    }
    return Number(value);
  };
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Converte um horário civil em `timeZone` para o instante UTC correspondente,
 * sem fixar offset `-03:00` (respeita regras do IANA via Intl).
 */
export function zonedCivilTimeToUtc(
  input: {
    year: number;
    month: number;
    day: number;
    hour?: number;
    minute?: number;
    second?: number;
  },
  timeZone: string = BILLING_TIME_ZONE,
): Date {
  const hour = input.hour ?? 0;
  const minute = input.minute ?? 0;
  const second = input.second ?? 0;

  // Candidato inicial: interpreta os números como se fossem UTC.
  let utcMs = Date.UTC(input.year, input.month - 1, input.day, hour, minute, second);
  for (let i = 0; i < 3; i += 1) {
    const seen = zonedParts(new Date(utcMs), timeZone);
    const asUtc = Date.UTC(
      seen.year,
      seen.month - 1,
      seen.day,
      seen.hour,
      seen.minute,
      seen.second,
    );
    const desired = Date.UTC(
      input.year,
      input.month - 1,
      input.day,
      hour,
      minute,
      second,
    );
    const delta = desired - asUtc;
    if (delta === 0) break;
    utcMs += delta;
  }
  return new Date(utcMs);
}

/**
 * Janela mensal semiaberta `[startUtc, endUtc)` no fuso `America/Sao_Paulo`.
 * Ex.: dez/2026 → start `2026-12-01T03:00:00.000Z`, end `2027-01-01T03:00:00.000Z`.
 */
export function currentMonthWindowUtc(now: Date = new Date()): MonthWindowUtc {
  const parts = zonedParts(now, BILLING_TIME_ZONE);
  const startUtc = zonedCivilTimeToUtc({
    year: parts.year,
    month: parts.month,
    day: 1,
  });
  const nextYear = parts.month === 12 ? parts.year + 1 : parts.year;
  const nextMonth = parts.month === 12 ? 1 : parts.month + 1;
  const endUtc = zonedCivilTimeToUtc({
    year: nextYear,
    month: nextMonth,
    day: 1,
  });
  const competence = `${parts.year}-${String(parts.month).padStart(2, '0')}`;
  return { startUtc, endUtc, competence };
}
