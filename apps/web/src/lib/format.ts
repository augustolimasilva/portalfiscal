/** Remove tudo que não for dígito (útil para CNPJ). */
export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

/** Máscara visual de CNPJ: 00.000.000/0000-00 */
export function formatCnpj(value: string): string {
  const digits = digitsOnly(value).slice(0, 14);
  const parts = [
    digits.slice(0, 2),
    digits.slice(2, 5),
    digits.slice(5, 8),
    digits.slice(8, 12),
    digits.slice(12, 14),
  ];

  let result = parts[0] ?? '';
  if (digits.length > 2) result += `.${parts[1]}`;
  if (digits.length > 5) result += `.${parts[2]}`;
  if (digits.length > 8) result += `/${parts[3]}`;
  if (digits.length > 12) result += `-${parts[4]}`;
  return result;
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/** Formata valores monetários em BRL (`pt-BR`). Aceita string decimal ou number. */
export function formatBrl(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return '—';
  }
  return brlFormatter.format(numeric);
}

export function formatPercent(value: number, digits = 1): string {
  return `${value.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

export function formatIsoDate(value: string | null | undefined): string {
  if (!value) return '—';
  const dateOnly = value.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Data/hora ISO → `dd/mm/aaaa HH:mm` (pt-BR). */
export function formatIsoDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Competência atual no fuso local: `YYYY-MM`. */
export function currentCompetence(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function isValidCompetence(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Rótulo legível: `2026-12` → `dez./2026`. */
export function formatCompetenceLabel(competence: string): string {
  if (!isValidCompetence(competence)) return competence;
  const [year, month] = competence.split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  const label = date.toLocaleDateString('pt-BR', {
    month: 'short',
    year: 'numeric',
  });
  return label.replace(' de ', '/');
}

export function shiftCompetence(competence: string, deltaMonths: number): string {
  if (!isValidCompetence(competence)) return competence;
  const [yearRaw, monthRaw] = competence.split('-');
  const year = Number(yearRaw);
  const monthIndex = Number(monthRaw) - 1;
  const date = new Date(year, monthIndex + deltaMonths, 1);
  return currentCompetence(date);
}
