import { describe, expect, it } from 'vitest';

import {
  FINDING_CODE_FALLBACK,
  FINDING_CODE_LABELS,
  captureJobStatusLabel,
  displayEngineVersion,
  findingCodeLabel,
  platformRoleLabel,
  reportAuthorLabel,
  reportDeliveryStatusLabel,
  reportGenerationErrorLabel,
  reportKpiLabel,
  reportKpiValue,
  sanitizeReportPreviewLine,
  tenantRoleLabel,
} from './labels-ui';

describe('labels-ui', () => {
  it('traduz papéis do escritório', () => {
    expect(tenantRoleLabel('TENANT_OWNER')).toBe('Dono');
    expect(tenantRoleLabel('FISCAL_ANALYST')).toBe('Analista fiscal');
  });

  it('traduz papéis da plataforma', () => {
    expect(platformRoleLabel('PLATFORM_SALES_CS')).toBe('Comercial');
  });

  it('traduz status de captura', () => {
    expect(captureJobStatusLabel('COMPLETED')).toBe('Concluído');
    expect(captureJobStatusLabel('RUNNING')).toBe('Em andamento');
  });

  it('traduz falha de geração de relatório sem expor código cru', () => {
    expect(reportGenerationErrorLabel('TENANT_PAST_DUE')).toBe(
      'Não gerado: assinatura em atraso',
    );
    expect(reportGenerationErrorLabel('TENANT_ACCESS_DENIED')).toBe(
      'Não gerado: acesso do escritório bloqueado',
    );
    expect(reportGenerationErrorLabel('TENANT_PAST_DUE')).not.toContain(
      'TENANT_',
    );
    expect(reportGenerationErrorLabel('UNKNOWN')).toBe(
      'Não gerado: não foi possível concluir o relatório',
    );
    expect(reportDeliveryStatusLabel('QUEUED')).toBe('Processando');
    expect(
      reportDeliveryStatusLabel('QUEUED', 'TENANT_PAST_DUE'),
    ).toBe('Não gerado: assinatura em atraso');
    expect(
      reportDeliveryStatusLabel('QUEUED', 'TENANT_ACCESS_DENIED'),
    ).toBe('Não gerado: acesso do escritório bloqueado');
  });

  it('traduz todos os códigos de achado do motor RTC', () => {
    expect(Object.keys(FINDING_CODE_LABELS).sort()).toEqual(
      [
        'CBS_RATE_DIVERGENCE',
        'CST_CCLASSTRIB_MISMATCH',
        'IBS_RATE_DIVERGENCE',
        'INVALID_CST',
        'MISSING_IBSCBS_GROUP',
        'UNMAPPED_NCM',
        'XSD_ERROR',
      ].sort(),
    );
    expect(findingCodeLabel('CBS_RATE_DIVERGENCE')).toBe(
      'Alíquota de CBS divergente',
    );
    expect(findingCodeLabel('IBS_RATE_DIVERGENCE')).toBe(
      'Alíquota de IBS divergente',
    );
    expect(findingCodeLabel('INVALID_CST')).toBe('CST IBS/CBS inválido');
    expect(findingCodeLabel('CST_CCLASSTRIB_MISMATCH')).toBe(
      'CST incompatível com a classificação tributária',
    );
    expect(findingCodeLabel('MISSING_IBSCBS_GROUP')).toBe(
      'Grupo IBS/CBS ausente',
    );
    expect(findingCodeLabel('UNMAPPED_NCM')).toBe(
      'NCM sem mapeamento oficial',
    );
    expect(findingCodeLabel('XSD_ERROR')).toBe('Erro estrutural no XML');
  });

  it('fallback de código de achado nunca devolve o enum cru', () => {
    expect(findingCodeLabel('UNKNOWN_CODE_XYZ')).toBe(FINDING_CODE_FALLBACK);
    expect(findingCodeLabel('UNKNOWN_CODE_XYZ')).toBe('Divergência fiscal');
    expect(findingCodeLabel('UNKNOWN_CODE_XYZ')).not.toBe('UNKNOWN_CODE_XYZ');
    expect(findingCodeLabel('')).toBe(FINDING_CODE_FALLBACK);
  });

  it('rótulo de autor do relatório prioriza nome, depois e-mail', () => {
    expect(
      reportAuthorLabel({ name: 'Carlos Lima', email: 'c@ex.com' }),
    ).toBe('Carlos Lima');
    expect(reportAuthorLabel({ name: null, email: 'c@ex.com' })).toBe(
      'c@ex.com',
    );
    expect(reportAuthorLabel({ name: 'Equipe de suporte', email: null })).toBe(
      'Equipe de suporte',
    );
    expect(reportAuthorLabel({ name: null, email: null })).toBe(
      'Usuário removido',
    );
    expect(reportAuthorLabel({ name: null, email: null })).not.toMatch(
      /[0-9a-f]{8}/i,
    );
  });

  it('traduz P_base / P_final nos KPIs da prévia', () => {
    expect(reportKpiLabel('P_base')).toBe('Preço base');
    expect(reportKpiLabel('P_final')).toBe('Preço final');
    expect(reportKpiLabel('CBS')).toBe('CBS');
  });

  it('formata risco legado 26.00 em BRL pt-BR na prévia', () => {
    expect(reportKpiValue('Risco total (R$)', '26.00')).toMatch(/R\$\s*26,00/);
    expect(reportKpiValue('Risco total', '26.00')).toMatch(/R\$\s*26,00/);
    expect(reportKpiValue('Conciliadas', '3')).toBe('3');
    expect(reportKpiValue('Risco total', 'R$ 26,00')).toBe('R$ 26,00');
  });

  it('oculta versões mock/teste fora de desenvolvimento sem rotular como oficial', () => {
    expect(displayEngineVersion('mock-1.0.0')).toBe('Versão de teste');
    expect(
      displayEngineVersion('rtc-regular-1.2.0', { engineMode: 'mock' }),
    ).toBe('Versão de teste');
    expect(
      displayEngineVersion('1.4.2', { engineMode: 'sandbox' }),
    ).toBe('Versão de teste');
    expect(displayEngineVersion('rtc-regular-1.2.0')).toBe('rtc-regular-1.2.0');
    expect(displayEngineVersion('sync:boot')).toBe('Atualização automática');
    expect(displayEngineVersion('mock-1.0.0')).not.toBe('Versão oficial');
  });

  it('remove linhas técnicas da prévia de relatório', () => {
    expect(sanitizeReportPreviewLine('sourceKind: debitos')).toBeNull();
    expect(
      sanitizeReportPreviewLine('fiscalRuleVersionId: aaaaaaaa-bbbb'),
    ).toBeNull();
    expect(
      sanitizeReportPreviewLine('1. P_base=10 CBS=1 P_final=11'),
    ).toBe('1. Preço base=10 CBS=1 Preço final=11');
  });
});
