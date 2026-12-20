import type { Semaphore } from '@saas-fiscal/shared';

import type { ParetoClientRow } from '@/lib/api/types-fiscal';

export type SemaphoreCounts = {
  RED: number;
  AMBER: number;
  GREEN: number;
};

export function countSemaphores(
  rows: Array<Pick<ParetoClientRow, 'semaphore'>>,
): SemaphoreCounts {
  const counts: SemaphoreCounts = { RED: 0, AMBER: 0, GREEN: 0 };
  for (const row of rows) {
    counts[row.semaphore] += 1;
  }
  return counts;
}

/** Achados/clientes na faixa Pareto 80% (cumulativeRiskPercent <= 80 com risco > 0). */
export function isInPareto80Band(row: {
  cumulativeRiskPercent: number;
  riskBrl: string;
}): boolean {
  const risk = Number(row.riskBrl);
  return Number.isFinite(risk) && risk > 0 && row.cumulativeRiskPercent <= 80;
}

export function semaphoreLabel(semaphore: Semaphore): string {
  switch (semaphore) {
    case 'RED':
      return 'Crítico';
    case 'AMBER':
      return 'Atenção';
    case 'GREEN':
      return 'Conforme';
    default: {
      const _exhaustive: never = semaphore;
      return _exhaustive;
    }
  }
}

export function findingStatusLabel(status: string): string {
  switch (status) {
    case 'OPEN':
      return 'Aberto';
    case 'IN_REVIEW':
      return 'Em revisão';
    case 'MANUAL_REVIEW':
      return 'Revisão manual';
    case 'RESOLVED':
      return 'Resolvido';
    case 'IGNORED':
      return 'Ignorado';
    default:
      return status;
  }
}

export function findingSeverityLabel(severity: string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'Crítica';
    case 'HIGH':
      return 'Alta';
    case 'MEDIUM':
      return 'Média';
    case 'LOW':
      return 'Baixa';
    case 'INFO':
      return 'Info';
    default:
      return severity;
  }
}

export function batchStatusLabel(status: string): string {
  switch (status) {
    case 'QUEUED':
      return 'Na fila';
    case 'PROCESSING':
      return 'Processando';
    case 'COMPLETED':
      return 'Concluído';
    case 'PARTIAL_ERROR':
      return 'Concluído com falhas';
    case 'FAILED':
      return 'Falhou';
    default:
      return status;
  }
}

/** Ordena achados por riskBrl DESC (defesa no cliente; API já ordena assim). */
export function sortFindingsByRiskDesc<T extends { riskBrl: string }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const diff = Number(b.riskBrl) - Number(a.riskBrl);
    if (Number.isNaN(diff)) return 0;
    return diff;
  });
}
