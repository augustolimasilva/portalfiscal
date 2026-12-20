import { describe, expect, it } from 'vitest';

import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import { MockFiscalEngineAdapter } from '../fiscal-engine/adapters/mock-fiscal-engine.adapter';
import { parseFiscalXml } from './xml-parser';

const KEY_A = '35260111222333000181550010000000011000000001';
const KEY_B = '35260111222333000181550010000000011000000002';

const VALID_SIMULADO = `
<nfeSimulado>
  <accessKey44>${KEY_A}</accessKey44>
  <item>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <xProd>Item</xProd>
  </item>
</nfeSimulado>`;

function buildRealNfeXml(input: {
  accessKey44: string;
  ncm?: string;
  cst?: string;
  cClassTrib?: string;
  cnpj?: string;
}): string {
  const ncm = input.ncm ?? '01012100';
  const cst = input.cst ?? '000';
  const cClass = input.cClassTrib ?? '000001';
  const cnpj = input.cnpj ?? '11222333000181';
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe${input.accessKey44}" versao="4.00">
      <ide>
        <cUF>35</cUF>
        <cNF>00000001</cNF>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>1</nNF>
        <dhEmi>2026-01-15T10:00:00-03:00</dhEmi>
        <tpNF>1</tpNF>
      </ide>
      <emit>
        <CNPJ>${cnpj}</CNPJ>
        <xNome>Emitente Teste</xNome>
        <CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>22333444000162</CNPJ>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>1</cProd>
          <xProd>Produto com NCM zero à esquerda</xProd>
          <NCM>${ncm}</NCM>
          <CFOP>5102</CFOP>
          <qCom>1.0000</qCom>
          <vUnCom>1000.00</vUnCom>
          <vProd>1000.00</vProd>
        </prod>
        <imposto>
          <IBSCBS>
            <CST>${cst}</CST>
            <cClassTrib>${cClass}</cClassTrib>
            <gIBSCBS>
              <vCBS>9.00</vCBS>
              <vIBS>1.00</vIBS>
            </gIBSCBS>
          </IBSCBS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vNF>1000.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
  <protNFe>
    <infProt>
      <chNFe>${input.accessKey44}</chNFe>
      <cStat>100</cStat>
    </infProt>
  </protNFe>
</nfeProc>`;
}

describe('parseFiscalXml — XXE', () => {
  it('rejeita XML com <!DOCTYPE', () => {
    expect(() =>
      parseFiscalXml(
        `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${VALID_SIMULADO}`,
      ),
    ).toThrow(/DOCTYPE\/ENTITY/);
  });

  it('rejeita XML com <!ENTITY', () => {
    expect(() =>
      parseFiscalXml(`<!ENTITY xxe "boom">${VALID_SIMULADO}`),
    ).toThrow(/DOCTYPE\/ENTITY/);
  });

  it('aceita XML fiscal sem DOCTYPE/ENTITY', () => {
    const parsed = parseFiscalXml(VALID_SIMULADO);
    expect(parsed.items.length).toBeGreaterThan(0);
    expect(parsed.items[0]?.ncm).toBe('22030000');
    expect(parsed.accessKey44).toBe(KEY_A);
  });
});

describe('parseFiscalXml — N1 preservação de literais fiscais', () => {
  it('preserva chave de acesso 44 dígitos intacta (sem notação científica)', () => {
    const parsed = parseFiscalXml(buildRealNfeXml({ accessKey44: KEY_A }));
    expect(parsed.accessKey44).toBe(KEY_A);
    expect(parsed.accessKey44).toHaveLength(44);
    expect(parsed.accessKey44).toMatch(/^\d{44}$/);
    expect(parsed.accessKey44.includes('e') || parsed.accessKey44.includes('E')).toBe(
      false,
    );
  });

  it('duas chaves com mesmo prefixo de 20+ dígitos permanecem distintas', () => {
    const a = parseFiscalXml(buildRealNfeXml({ accessKey44: KEY_A }));
    const b = parseFiscalXml(buildRealNfeXml({ accessKey44: KEY_B }));
    expect(a.accessKey44).toBe(KEY_A);
    expect(b.accessKey44).toBe(KEY_B);
    expect(a.accessKey44).not.toBe(b.accessKey44);
    expect(a.accessKey44.slice(0, 20)).toBe(b.accessKey44.slice(0, 20));
  });

  it('preserva zeros à esquerda em CST, cClassTrib, NCM e CNPJ', () => {
    const parsed = parseFiscalXml(
      buildRealNfeXml({
        accessKey44: KEY_A,
        ncm: '01012100',
        cst: '000',
        cClassTrib: '000001',
        cnpj: '01234567000189',
      }),
    );
    expect(parsed.items[0]?.declaredCst).toBe('000');
    expect(parsed.items[0]?.declaredCclasstrib).toBe('000001');
    expect(parsed.items[0]?.ncm).toBe('01012100');
    expect(parsed.issuerCnpj).toBe('01234567000189');
    expect(parsed.crt).toBe(3);
    expect(parsed.items[0]?.itemNumber).toBe(1);
    expect(parsed.items[0]?.declaredCbsBrl).toBe('9.00');
    expect(parsed.items[0]?.declaredIbsBrl).toBe('1.00');
  });

  it('entrega literais com zeros intactos ao FiscalEngineService', async () => {
    const parsed = parseFiscalXml(
      buildRealNfeXml({
        accessKey44: KEY_A,
        ncm: '01012100',
        cst: '000',
        cClassTrib: '000001',
      }),
    );
    const engine = new FiscalEngineService();
    engine.setAdapterForTests(new MockFiscalEngineAdapter(), 'mock');
    const result = await engine.auditInvoice({
      accessKey44: parsed.accessKey44,
      xmlContent: '<!--scenario:1--><nfeSimulado/>',
      competence: '2026-01',
      taxRegime: 'LUCRO_PRESUMIDO',
      crt: parsed.crt,
      items: parsed.items.map((item) => ({
        itemNumber: item.itemNumber,
        ncm: item.ncm,
        cfop: item.cfop,
        xProd: item.xProd,
        totalValueBrl: item.totalValueBrl,
        declaredCst: item.declaredCst,
        declaredCclasstrib: item.declaredCclasstrib,
        declaredCbsBrl: item.declaredCbsBrl,
        declaredIbsBrl: item.declaredIbsBrl,
        hasIbscbsGroup: item.hasIbscbsGroup,
      })),
    });
    expect(parsed.accessKey44).toBe(KEY_A);
    expect(parsed.items[0]?.declaredCst).toBe('000');
    expect(parsed.items[0]?.declaredCclasstrib).toBe('000001');
    expect(parsed.items[0]?.ncm).toBe('01012100');
    expect(result.findings.some((f) => f.code === 'CST_CCLASSTRIB_MISMATCH')).toBe(
      false,
    );
    expect(result.findings.some((f) => f.code === 'INVALID_CST')).toBe(false);
  });
});
