import { formatIsoDate } from '@/lib/format';

export type TenantStatusName =
  | 'TRIAL'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'SUSPENDED'
  | 'CANCELED'
  | string;

export type SubscriptionStatusName =
  | 'ACTIVE'
  | 'OVERDUE'
  | 'TRIAL'
  | 'CANCELED'
  | string;

export type QuotaKind = 'clients' | 'xmls' | 'aiCredits';

export type QuotaLevel = 'ok' | 'warn' | 'full' | 'over';

export function tenantStatusLabel(
  status: TenantStatusName,
  opts?: { trialExpired?: boolean },
): string {
  if (status === 'TRIAL' && opts?.trialExpired) {
    return 'Período de teste encerrado';
  }
  switch (status) {
    case 'TRIAL':
      return 'Período de teste';
    case 'ACTIVE':
      return 'Ativo';
    case 'PAST_DUE':
      return 'Pagamento em atraso';
    case 'SUSPENDED':
      return 'Suspenso';
    case 'CANCELED':
      return 'Assinatura cancelada';
    default:
      return status;
  }
}

export function subscriptionStatusLabel(status: SubscriptionStatusName): string {
  switch (status) {
    case 'ACTIVE':
      return 'Assinatura ativa';
    case 'OVERDUE':
      return 'Pagamento em atraso';
    case 'TRIAL':
      return 'Período de teste';
    case 'CANCELED':
      return 'Assinatura cancelada';
    default:
      return status;
  }
}

export function invoiceStatusLabel(status: string): string {
  const normalized = status.trim().toUpperCase();
  switch (normalized) {
    case 'PENDING':
    case 'AWAITING_PAYMENT':
    case 'AWAITING_RISK_ANALYSIS':
      return 'Em aberto';
    case 'CONFIRMED':
    case 'RECEIVED':
    case 'RECEIVED_IN_CASH':
      return 'Pago';
    case 'OVERDUE':
      return 'Vencida';
    case 'REFUNDED':
    case 'REFUND_REQUESTED':
    case 'CHARGEBACK_REQUESTED':
    case 'CHARGEBACK_DISPUTE':
    case 'AWAITING_CHARGEBACK_REVERSAL':
      return 'Estornada';
    case 'UNKNOWN':
    case '':
      return 'Situação não informada';
    default:
      return 'Situação não informada';
  }
}

export function billingTypeLabel(type: string): string {
  switch (type) {
    case 'PIX':
      return 'Pix';
    case 'BOLETO':
      return 'Boleto';
    case 'CREDIT_CARD':
      return 'Cartão';
    default:
      return type;
  }
}

export function quotaRatio(used: number, max: number): number {
  if (max <= 0) {
    return used > 0 ? Number.POSITIVE_INFINITY : 0;
  }
  return used / max;
}

export function quotaLevel(used: number, max: number): QuotaLevel {
  const ratio = quotaRatio(used, max);
  if (ratio > 1) return 'over';
  if (ratio >= 1) return 'full';
  if (ratio >= 0.8) return 'warn';
  return 'ok';
}

export function quotaKindLabel(kind: QuotaKind): {
  unit: string;
  action: string;
} {
  switch (kind) {
    case 'clients':
      return { unit: 'CNPJs', action: 'cadastros' };
    case 'xmls':
      return { unit: 'XMLs do mês', action: 'envios' };
    case 'aiCredits':
      return { unit: 'créditos de IA', action: 'usos de IA' };
  }
}

export function quotaMessage(
  kind: QuotaKind,
  used: number,
  max: number,
): string | null {
  const level = quotaLevel(used, max);
  const { unit, action } = quotaKindLabel(kind);
  if (level === 'ok') return null;
  if (level === 'warn') {
    return `Você já usou ${used} de ${max} ${unit}.`;
  }
  if (level === 'full') {
    return `Limite de ${unit} atingido. Novos ${action} ficam bloqueados até a virada do mês ou a mudança de plano.`;
  }
  return `O uso atual (${used}) está acima do limite do plano (${max}). Nada foi apagado; novos ${action} ficam bloqueados até o uso caber no limite.`;
}

export function formatCentsBrl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function isTrialExpired(
  status: TenantStatusName,
  trialEndsAt: string | null | undefined,
  now = new Date(),
): boolean {
  if (status !== 'TRIAL' || !trialEndsAt) return false;
  const ends = new Date(trialEndsAt);
  return !Number.isNaN(ends.getTime()) && ends.getTime() <= now.getTime();
}

export function isCanceledPeriodEnded(
  status: TenantStatusName,
  currentPeriodEnd: string | null | undefined,
  now = new Date(),
): boolean {
  if (status !== 'CANCELED') return false;
  if (!currentPeriodEnd) return true;
  const ends = new Date(currentPeriodEnd);
  return Number.isNaN(ends.getTime()) || ends.getTime() <= now.getTime();
}

export type TenantAccessBannerKind =
  | 'PAST_DUE'
  | 'TRIAL_EXPIRED'
  | 'SUSPENDED'
  | 'SUSPENDED_PAID'
  | 'CANCELED_ACTIVE'
  | 'CANCELED_ENDED';

export function resolveTenantAccessBanner(input: {
  tenantStatus: TenantStatusName;
  trialEndsAt?: string | null;
  subscriptionStatus?: string | null;
  currentPeriodEnd?: string | null;
  now?: Date;
}): { kind: TenantAccessBannerKind; message: string; cta?: string } | null {
  const now = input.now ?? new Date();
  const { tenantStatus } = input;

  if (tenantStatus === 'PAST_DUE') {
    return {
      kind: 'PAST_DUE',
      message:
        'O pagamento do plano está em atraso. Você continua podendo consultar e baixar os resultados, mas novos envios, auditorias e usos de IA ficam bloqueados até a regularização.',
      cta: 'Regularizar pagamento',
    };
  }

  if (isTrialExpired(tenantStatus, input.trialEndsAt, now)) {
    return {
      kind: 'TRIAL_EXPIRED',
      message:
        'O período de teste terminou. Você continua podendo consultar e baixar os resultados, mas novos envios, auditorias e usos de IA ficam bloqueados. Escolha um plano para continuar.',
      cta: 'Escolher plano',
    };
  }

  if (tenantStatus === 'SUSPENDED') {
    if (input.subscriptionStatus === 'ACTIVE') {
      return {
        kind: 'SUSPENDED_PAID',
        message:
          'Recebemos o pagamento. A suspensão continua até a liberação pela equipe da plataforma.',
        cta: 'Ver plano e faturas',
      };
    }
    return {
      kind: 'SUSPENDED',
      message:
        'O acesso deste escritório está suspenso. Para regularizar, consulte o plano e as faturas ou fale com o suporte.',
      cta: 'Ver plano',
    };
  }

  if (tenantStatus === 'CANCELED') {
    if (isCanceledPeriodEnded(tenantStatus, input.currentPeriodEnd, now)) {
      return {
        kind: 'CANCELED_ENDED',
        message:
          'A assinatura foi cancelada e o período pago terminou. Escolha um plano para voltar a usar o escritório.',
        cta: 'Escolher plano',
      };
    }
    return {
      kind: 'CANCELED_ACTIVE',
      message: `A assinatura foi cancelada. O acesso continua até ${formatIsoDate(input.currentPeriodEnd)}.`,
      cta: 'Ver plano',
    };
  }

  return null;
}

export const IMPERSONATION_BILLING_MESSAGE =
  'Durante o acesso de suporte, as informações de plano e as chaves de acesso não ficam disponíveis.';

export const OWNER_ONLY_AREA_MESSAGE =
  'Esta área é exclusiva do responsável pelo escritório.';

/** Mensagem amigável para 409 CHECKOUT_IN_PROGRESS (#94). */
export const CHECKOUT_IN_PROGRESS_MESSAGE =
  'Já existe um checkout em andamento. Aguarde alguns segundos e tente novamente.';

/** Estado BLOCKED em /app/api-webhooks (QA PR #98 O1). */
export const API_KEYS_BLOCKED_MESSAGE =
  'Integrações indisponíveis enquanto a conta estiver suspensa. Regularize o plano para voltar a usar.';

export const API_KEYS_BLOCKED_CANCELED_MESSAGE =
  'Integrações indisponíveis enquanto a conta estiver cancelada. Regularize o plano para voltar a usar.';

export function apiKeysBlockedMessage(
  tenantStatus: string | null | undefined,
): string {
  if (tenantStatus === 'CANCELED') {
    return API_KEYS_BLOCKED_CANCELED_MESSAGE;
  }
  return API_KEYS_BLOCKED_MESSAGE;
}

/** Criação bloqueada em READ_ONLY (PAST_DUE / trial expirado). */
export const API_KEYS_CREATE_BLOCKED_MESSAGE =
  'A criação de novas chaves fica indisponível enquanto o escritório estiver com pagamento em atraso ou teste encerrado. A revogação de chaves existentes continua liberada.';
