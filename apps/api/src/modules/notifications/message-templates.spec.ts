import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { describe, expect, it } from 'vitest';

import { buildEmailContent, buildWhatsAppBody } from './message-templates';

describe('message-templates', () => {
  it('prévia WhatsApp inclui aviso CRC e não inclui chave de acesso', () => {
    const body = buildWhatsAppBody('alerta_divergencia_ibs_cbs_v1', {
      clienteNome: 'ACME',
      competencia: '2026-12',
      riscoBrl: '15.00',
      qtdDivergencias: '2',
    });
    expect(body).toContain(CRC_DISCLAIMER);
    expect(body).not.toMatch(/\d{44}/);
    expect(body.toLowerCase()).not.toContain('chave de acesso');
  });

  it('e-mail inclui CRC no corpo', () => {
    const email = buildEmailContent('alerta_apuracao_cbs_v1', {
      clienteNome: 'ACME',
      competencia: '2026-12',
      riscoBrl: '15.00',
      qtdDivergencias: '1',
    });
    expect(email.body).toContain(CRC_DISCLAIMER);
    expect(email.subject).toContain('Apuração');
  });
});
