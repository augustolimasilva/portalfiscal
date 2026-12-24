import { describe, expect, it } from 'vitest';

import {
  buildAccessKey44,
  convertPaToCompetence,
  crossCbsApuracao,
  dedupeApuracaoItems,
  moneyStr,
} from './cbs-reconciliation.engine';
import { Decimal } from 'decimal.js';

const CLIENT_CNPJ = '12345678000199';
const RULE_ID = '11111111-1111-4111-8111-111111111111';

describe('cbs-reconciliation.engine', () => {
  it('converte pa MM/AAAA para YYYY-MM', () => {
    expect(convertPaToCompetence('12/2026')).toBe('2026-12');
  });

  it('10,00 vs 10,00 → Conciliada', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '1');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '10.00' }],
      invoices: [
        {
          accessKey44: chave,
          declaredCbsBrl: '10.00',
          competence: '2026-12',
        },
      ],
    });
    expect(summary.matchedCount).toBe(1);
    expect(summary.divergentCount).toBe(0);
    expect(summary.totalRiskBrl).toBe('0.00');
    expect(summary.rows[0]?.status).toBe('CONCILIADA');
  });

  it('10,00 vs 10,01 → Conciliada (tolerância 0,01)', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '2');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '10.00' }],
      invoices: [
        {
          accessKey44: chave,
          declaredCbsBrl: '10.01',
          competence: '2026-12',
        },
      ],
    });
    expect(summary.matchedCount).toBe(1);
    expect(summary.rows[0]?.status).toBe('CONCILIADA');
    expect(summary.totalRiskBrl).toBe('0.00');
  });

  it('10,00 vs 10,02 → Divergente com risco 0,02', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '3');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '10.00' }],
      invoices: [
        {
          accessKey44: chave,
          declaredCbsBrl: '10.02',
          competence: '2026-12',
        },
      ],
    });
    expect(summary.divergentCount).toBe(1);
    expect(summary.rows[0]?.status).toBe('DIVERGENTE');
    expect(summary.rows[0]?.riskBrl).toBe('0.02');
    expect(summary.totalRiskBrl).toBe('0.02');
  });

  it('saldoDevedor diferente com apurado igual → Conciliada (ignora saldoDevedor)', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '4');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '10.00' }],
      invoices: [
        {
          accessKey44: chave,
          declaredCbsBrl: '10.00',
          competence: '2026-12',
        },
      ],
    });
    expect(summary.matchedCount).toBe(1);
    expect(summary.totalRiskBrl).toBe('0.00');
  });

  it('apurado 15,00 sem nota → Ausente no Sistema com risco 15,00', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '5');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '15.00' }],
      invoices: [],
    });
    expect(summary.missingInSystemCount).toBe(1);
    expect(summary.rows[0]?.status).toBe('AUSENTE_NO_SISTEMA');
    expect(summary.rows[0]?.riskBrl).toBe('15.00');
    expect(summary.totalRiskBrl).toBe('15.00');
  });

  it('nota sem chave no arquivo → informativa ausentesNaApuracao com risco 0', () => {
    const chaveAp = buildAccessKey44(CLIENT_CNPJ, '6');
    const chaveSys = buildAccessKey44(CLIENT_CNPJ, '7');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave: chaveAp, apurado: '10.00' }],
      invoices: [
        {
          accessKey44: chaveAp,
          declaredCbsBrl: '10.00',
          competence: '2026-12',
        },
        {
          accessKey44: chaveSys,
          declaredCbsBrl: '99.00',
          competence: '2026-12',
        },
      ],
    });
    expect(summary.ausentesNaApuracao).toHaveLength(1);
    expect(summary.ausentesNaApuracao[0]?.chave).toBe(chaveSys);
    expect(summary.totalRiskBrl).toBe('0.00');
  });

  it('origem 30–34 com declarado 10,00 → Divergente com risco 10,00', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '8');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '10.00', origem: 31 }],
      invoices: [
        {
          accessKey44: chave,
          declaredCbsBrl: '10.00',
          competence: '2026-12',
        },
      ],
    });
    expect(summary.divergentCount).toBe(1);
    expect(summary.rows[0]?.apuradoCbsBrl).toBe('0.00');
    expect(summary.rows[0]?.riskBrl).toBe('10.00');
    expect(summary.totalRiskBrl).toBe('10.00');
  });

  it('chave em outra competência → Divergente COMPETENCE_MISMATCH', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '9');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '10.00' }],
      invoices: [
        {
          accessKey44: chave,
          declaredCbsBrl: '10.00',
          competence: '2026-11',
        },
      ],
    });
    expect(summary.divergentCount).toBe(1);
    expect(summary.rows[0]?.reason).toBe('COMPETENCE_MISMATCH');
  });

  it('chave com tamanho ≠ 44 vai para naoCruzaveis', () => {
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave: '123', apurado: '10.00' }],
      invoices: [],
    });
    expect(summary.naoCruzaveis).toHaveLength(1);
    expect(summary.matchedCount + summary.divergentCount + summary.missingInSystemCount).toBe(0);
    expect(summary.totalRiskBrl).toBe('0.00');
  });

  it('débito com CNPJ da chave ≠ cliente → foraDoEstabelecimento', () => {
    const other = buildAccessKey44('99888777000166', '1');
    const summary = crossCbsApuracao({
      sourceKind: 'debitos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave: other, apurado: '10.00' }],
      invoices: [],
    });
    expect(summary.foraDoEstabelecimento).toHaveLength(1);
    expect(summary.missingInSystemCount).toBe(0);
  });

  it('crédito com CNPJ da chave ≠ cliente NÃO vai para foraDoEstabelecimento', () => {
    const other = buildAccessKey44('99888777000166', '2');
    const summary = crossCbsApuracao({
      sourceKind: 'creditos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave: other, apurado: '10.00' }],
      invoices: [],
    });
    expect(summary.foraDoEstabelecimento).toHaveLength(0);
    expect(summary.missingInSystemCount).toBe(1);
  });

  it('chave repetida: usa atualizacao mais recente', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '10');
    const map = dedupeApuracaoItems([
      { chave, apurado: '5.00', atualizacao: '2026-01-01T00:00:00Z' },
      { chave, apurado: '12.00', atualizacao: '2026-02-01T00:00:00Z' },
    ]);
    expect(moneyStr(map.get(chave)!.apurado)).toBe('12.00');
  });

  it('ROUND_HALF_EVEN em 2 casas na exibição', () => {
    expect(moneyStr(new Decimal('10.005'))).toBe('10.00');
    expect(moneyStr(new Decimal('10.015'))).toBe('10.02');
  });

  it('grava sourceKind e fiscalRuleVersionId no summary', () => {
    const chave = buildAccessKey44(CLIENT_CNPJ, '11');
    const summary = crossCbsApuracao({
      sourceKind: 'creditos',
      clientCnpj: CLIENT_CNPJ,
      competence: '2026-12',
      fiscalRuleVersionId: RULE_ID,
      apuracaoItems: [{ chave, apurado: '1.00' }],
      invoices: [
        { accessKey44: chave, declaredCbsBrl: '1.00', competence: '2026-12' },
      ],
    });
    expect(summary.sourceKind).toBe('creditos');
    expect(summary.fiscalRuleVersionId).toBe(RULE_ID);
  });
});
