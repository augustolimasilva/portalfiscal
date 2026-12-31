import { tenantStatusLabel } from '@/lib/billing-ui';

export type ReactivationPreview = {
  resultingStatus: 'ACTIVE' | 'PAST_DUE' | 'TRIAL' | 'CANCELED';
  requiresNewCheckout: boolean;
  summary: string;
  details: string;
};

/** Espelha resolveCanceledReactivationStatus do backend (#70 §4). */
export function previewCanceledReactivation(
  subscriptionStatus: string | null | undefined,
): ReactivationPreview {
  if (subscriptionStatus === 'ACTIVE') {
    return {
      resultingStatus: 'ACTIVE',
      requiresNewCheckout: false,
      summary: 'O escritório voltará para Ativo.',
      details:
        'Há assinatura ativa. Esta ação não cria cobrança nova; o Dono continua no plano atual.',
    };
  }
  if (subscriptionStatus === 'OVERDUE') {
    return {
      resultingStatus: 'PAST_DUE',
      requiresNewCheckout: false,
      summary: 'O escritório voltará para Pagamento em atraso.',
      details:
        'A assinatura está em atraso. A leitura continua liberada; o Dono regulariza pelo plano e pelas faturas.',
    };
  }
  const needsCheckout =
    subscriptionStatus == null || subscriptionStatus === 'CANCELED';
  return {
    resultingStatus: 'TRIAL',
    requiresNewCheckout: needsCheckout,
    summary:
      'O escritório voltará para Período de teste (somente leitura até o checkout).',
    details: needsCheckout
      ? 'Não há assinatura vigente. Esta reativação não cria cobrança. O responsável pelo escritório precisa escolher um plano e pagar no /app/plano para voltar a escrever.'
      : 'Há assinatura em trial ainda sem pagamento confirmado. Esta reativação não cria cobrança. O Dono completa o checkout em /app/plano para ativar a cobrança.',
  };
}

/** Espelha resolveSuspendedReactivationStatus do backend (#70 §4). */
export function previewSuspendedReactivation(
  subscriptionStatus: string | null | undefined,
): ReactivationPreview {
  if (subscriptionStatus === 'CANCELED') {
    return {
      resultingStatus: 'CANCELED',
      requiresNewCheckout: true,
      summary: 'O escritório voltará para Assinatura cancelada.',
      details:
        'A assinatura mais recente está cancelada. Depois, use a reativação de cancelado se quiser liberar o trial/leitura.',
    };
  }
  if (subscriptionStatus === 'OVERDUE') {
    return {
      resultingStatus: 'PAST_DUE',
      requiresNewCheckout: false,
      summary: 'O escritório voltará para Pagamento em atraso.',
      details: 'A assinatura está em atraso; o Dono regulariza pelo plano.',
    };
  }
  if (subscriptionStatus === 'ACTIVE') {
    return {
      resultingStatus: 'ACTIVE',
      requiresNewCheckout: false,
      summary: 'O escritório voltará para Ativo.',
      details: 'Há assinatura ativa. A suspensão será removida.',
    };
  }
  return {
    resultingStatus: 'TRIAL',
    requiresNewCheckout: subscriptionStatus == null,
    summary: `O escritório voltará para ${tenantStatusLabel('TRIAL')}.`,
    details:
      'Sem assinatura ativa. Se o período de teste já encerrou, o escritório fica só em leitura até um novo checkout.',
  };
}
