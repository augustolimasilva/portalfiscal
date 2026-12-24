import type { CatalogApprovalStatus } from '@/lib/api/types-fiscal';

export function catalogStatusLabel(status: CatalogApprovalStatus): string {
  switch (status) {
    case 'PENDING_AI':
      return 'Pendente de IA';
    case 'AI_SUGGESTED':
      return 'Sugestão da IA';
    case 'MANUAL_REVIEW':
      return 'Revisão manual';
    case 'APPROVED':
      return 'Aprovado';
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function isManualReviewStatus(status: CatalogApprovalStatus): boolean {
  return status === 'MANUAL_REVIEW';
}
