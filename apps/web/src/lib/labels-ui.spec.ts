import { describe, expect, it } from 'vitest';

import {
  FINDING_CODE_FALLBACK,
  FINDING_CODE_LABELS,
  captureJobStatusLabel,
  findingCodeLabel,
  platformRoleLabel,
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
});
