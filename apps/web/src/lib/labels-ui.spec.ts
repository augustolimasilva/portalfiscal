import { describe, expect, it } from 'vitest';

import {
  captureJobStatusLabel,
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
});
