/** Rótulos em português para papéis, status, jobs e achados (UX contador). */

import type { TenantRole } from '@/lib/api/types';

const TENANT_ROLE_LABELS: Record<TenantRole, string> = {
  TENANT_OWNER: 'Dono',
  FISCAL_ADMIN: 'Admin fiscal',
  FISCAL_ANALYST: 'Analista fiscal',
  VIEWER: 'Somente leitura',
};

const PLATFORM_ROLE_LABELS: Record<string, string> = {
  PLATFORM_SUPER_ADMIN: 'Super admin',
  PLATFORM_SUPPORT: 'Suporte',
  PLATFORM_SALES_CS: 'Comercial',
};

const CAPTURE_JOB_STATUS_LABELS: Record<string, string> = {
  QUEUED: 'Na fila',
  RUNNING: 'Em andamento',
  COMPLETED: 'Concluído',
  FAILED: 'Falhou',
};

/**
 * Códigos emitidos pelo motor RTC (`FindingCode` em
 * `apps/api/.../fiscal-engine.types.ts`). Fallback genérico — nunca o enum cru.
 */
export const FINDING_CODE_LABELS = {
  CBS_RATE_DIVERGENCE: 'Alíquota de CBS divergente',
  IBS_RATE_DIVERGENCE: 'Alíquota de IBS divergente',
  INVALID_CST: 'CST IBS/CBS inválido',
  CST_CCLASSTRIB_MISMATCH: 'CST incompatível com a classificação tributária',
  MISSING_IBSCBS_GROUP: 'Grupo IBS/CBS ausente',
  UNMAPPED_NCM: 'NCM sem mapeamento oficial',
  XSD_ERROR: 'Erro estrutural no XML',
} as const;

export type KnownFindingCode = keyof typeof FINDING_CODE_LABELS;

export const FINDING_CODE_FALLBACK = 'Divergência fiscal';

export function tenantRoleLabel(role: string): string {
  return TENANT_ROLE_LABELS[role as TenantRole] ?? role;
}

export function platformRoleLabel(role: string): string {
  return PLATFORM_ROLE_LABELS[role] ?? role;
}

export function captureJobStatusLabel(status: string): string {
  return CAPTURE_JOB_STATUS_LABELS[status] ?? status;
}

const REPORT_GENERATION_ERROR_LABELS: Record<string, string> = {
  TENANT_PAST_DUE: 'Não gerado: assinatura em atraso',
  TENANT_ACCESS_DENIED: 'Não gerado: acesso do escritório bloqueado',
};

const REPORT_GENERATION_ERROR_FALLBACK =
  'Não gerado: não foi possível concluir o relatório';

/**
 * Falha terminal de geração de relatório (Worker TenantAccess).
 * Nunca devolve o código cru (TENANT_PAST_DUE / …).
 */
export function reportGenerationErrorLabel(
  code: string | null | undefined,
): string {
  const key = code?.trim() ?? '';
  if (!key) return REPORT_GENERATION_ERROR_FALLBACK;
  return REPORT_GENERATION_ERROR_LABELS[key] ?? REPORT_GENERATION_ERROR_FALLBACK;
}

/** QUEUED sem generationError = ainda processando; com erro = terminal (enum sem FAILED). */
export function reportDeliveryStatusLabel(
  status: string,
  generationError?: string | null,
): string {
  if (generationError) {
    return reportGenerationErrorLabel(generationError);
  }
  switch (status) {
    case 'QUEUED':
      return 'Processando';
    case 'GENERATED':
      return 'Gerado';
    case 'SENT_WHATSAPP':
      return 'Enviado WhatsApp';
    case 'SENT_EMAIL':
      return 'Enviado E-mail';
    case 'DOWNLOADED':
      return 'Baixado';
    default:
      return status;
  }
}

export function findingCodeLabel(code: string): string {
  if (Object.prototype.hasOwnProperty.call(FINDING_CODE_LABELS, code)) {
    return FINDING_CODE_LABELS[code as KnownFindingCode];
  }
  return FINDING_CODE_FALLBACK;
}

/** Autor do relatório: nome → e-mail → fallback (nunca UUID). */
export function reportAuthorLabel(author: {
  name: string | null;
  email: string | null;
}): string {
  const name = author.name?.trim();
  if (name) return name;
  const email = author.email?.trim();
  if (email) return email;
  return 'Usuário removido';
}

/** KPI de prévia: P_base/P_final legados → rótulos em português. */
export function reportKpiLabel(label: string): string {
  if (label === 'P_base' || label === 'pBase' || label === 'pBase2027') {
    return 'Preço base';
  }
  if (label === 'P_final' || label === 'pFinal' || label === 'pFinal2027') {
    return 'Preço final';
  }
  if (label === 'Risco total (R$)') {
    return 'Risco total';
  }
  return label;
}

/** KPI monetário legado (`26.00`) → `R$ 26,00` na prévia. */
export function reportKpiValue(label: string, value: string): string {
  const raw = value.trim();
  if (!raw) return value;
  if (/^R\$\s*\d/.test(raw) && raw.includes(',')) return value;
  const moneyLabel = /risco|preço|valor|brl|r\$/i.test(label);
  if (!moneyLabel || !/^-?\d+(\.\d+)?$/.test(raw)) return value;
  const n = Number(raw);
  if (!Number.isFinite(n)) return value;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export type EngineDisplayContext = {
  /** Modo do motor / fonte das regras (mock, sandbox, homolog…). */
  engineMode?: string | null;
};

function isTestEngineMode(mode: string | null | undefined): boolean {
  const m = mode?.trim().toLowerCase() ?? '';
  return (
    m === 'mock' ||
    m === 'sandbox' ||
    m === 'homolog' ||
    m === 'homologacao' ||
    m === 'homologação'
  );
}

function looksLikeMockVersion(value: string): boolean {
  return (
    /^mock([:_-]|$)/i.test(value) || value.toLowerCase().includes('mock-')
  );
}

/**
 * Versões do motor RTC.
 * Em modo de teste (mock/sandbox/homolog) ou com valor mock: "Versão de teste".
 * Fora de development, o valor cru `mock-…` nunca é exibido.
 * Nunca rotula como oficial o que é de teste.
 */
export function displayEngineVersion(
  value: string | null | undefined,
  ctx?: EngineDisplayContext,
): string {
  const raw = value?.trim() ?? '';
  if (!raw) return '—';
  const testMode = isTestEngineMode(ctx?.engineMode);
  const mockValue = looksLikeMockVersion(raw);

  if (process.env.NODE_ENV === 'development' && !testMode) {
    if (raw.toLowerCase().startsWith('sync:')) {
      return 'Atualização automática';
    }
    return raw;
  }

  if (testMode || mockValue) {
    return 'Versão de teste';
  }
  if (raw.toLowerCase().startsWith('sync:')) {
    return 'Atualização automática';
  }
  return raw;
}

/** Remove linhas técnicas legadas da prévia (sourceKind / UUID). */
export function sanitizeReportPreviewLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (/^sourceKind\s*:/i.test(trimmed)) return null;
  if (/^fiscalRuleVersionId\s*:/i.test(trimmed)) return null;
  if (/fiscal_rule_version_id/i.test(trimmed)) return null;
  return trimmed
    .replaceAll('P_base=', 'Preço base=')
    .replaceAll('P_final=', 'Preço final=');
}
