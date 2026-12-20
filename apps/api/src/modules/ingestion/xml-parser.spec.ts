import { describe, expect, it } from 'vitest';

import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import { MockFiscalEngineAdapter } from '../fiscal-engine/adapters/mock-fiscal-engine.adapter';
import { parseFiscalXml, parseFiscalXmlDocuments } from './xml-parser';

const KEY_A = '35260111222333000181550010000000011000000001';
const KEY_B = '35260111222333000181550010000000011000000002';
const KEY_C = '35260111222333000181550010000000011000000003';

const VALID_SIMULADO = `
<nfeSimulado>
  <accessKey44>${KEY_A}</accessKey44>
  <item>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <xProd>Item</xProd>
  </item>
</nfeSimulado>`;

function buildOfficialIbscbsBlock(input?: {
  cst?: string;
  cClassTrib?: string;
  vCbs?: string;
  vIbsUf?: string;
  vIbsMun?: string;
  /** Layout legado de testes: vCBS/vIBS direto em gIBSCBS */
  legacyDirect?: boolean;
}): string {
  const cst = input?.cst ?? '000';
  const cClass = input?.cClassTrib ?? '000001';
  const vCbs = input?.vCbs ?? '9.00';
  const vIbsUf = input?.vIbsUf ?? '0.60';
  const vIbsMun = input?.vIbsMun ?? '0.40';

  if (input?.legacyDirect) {
    return `<IBSCBS>
            <CST>${cst}</CST>
            <cClassTrib>${cClass}</cClassTrib>
            <gIBSCBS>
              <vCBS>${vCbs}</vCBS>
              <vIBS>${(Number(vIbsUf) + Number(vIbsMun)).toFixed(2)}</vIBS>
            </gIBSCBS>
          </IBSCBS>`;
  }

  return `<IBSCBS>
            <CST>${cst}</CST>
            <cClassTrib>${cClass}</cClassTrib>
            <gIBSCBS>
              <gIBSUF>
                <vIBSUF>${vIbsUf}</vIBSUF>
              </gIBSUF>
              <gIBSMun>
                <vIBSMun>${vIbsMun}</vIBSMun>
              </gIBSMun>
              <gCBS>
                <vCBS>${vCbs}</vCBS>
              </gCBS>
            </gIBSCBS>
          </IBSCBS>`;
}

function buildRealNfeXml(input: {
  accessKey44: string;
  ncm?: string;
  cst?: string;
  cClassTrib?: string;
  cnpj?: string;
  vCbs?: string;
  vIbsUf?: string;
  vIbsMun?: string;
  legacyDirect?: boolean;
  envelope?: 'nfeProc' | 'enviNFe' | 'bare';
}): string {
  const ncm = input.ncm ?? '01012100';
  const cnpj = input.cnpj ?? '11222333000181';
  const ibscbs = buildOfficialIbscbsBlock(input);
  const nfeInner = `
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
          ${ibscbs}
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vNF>1000.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>`;

  if (input.envelope === 'enviNFe') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <idLote>1</idLote>
  <NFe>${nfeInner}</NFe>
</enviNFe>`;
  }

  if (input.envelope === 'bare') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe">${nfeInner}</NFe>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>${nfeInner}</NFe>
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
        legacyDirect: true,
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
        legacyDirect: true,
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

describe('parseFiscalXml — N2 layout oficial NT 2025.002-RTC', () => {
  it('lê gIBSCBS/gCBS/vCBS e soma gIBSUF+gIBSMun sem falso positivo no motor', async () => {
    const parsed = parseFiscalXml(
      buildRealNfeXml({
        accessKey44: KEY_A,
        vCbs: '9.00',
        vIbsUf: '0.60',
        vIbsMun: '0.40',
      }),
    );
    expect(parsed.items[0]?.declaredCbsBrl).toBe('9.00');
    expect(parsed.items[0]?.declaredIbsBrl).toBe('1.00');
    expect(parsed.declaredCbsBrl).toBe('9.00');
    expect(parsed.declaredIbsBrl).toBe('1.00');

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

    expect(result.findings).toHaveLength(0);
    expect(result.calcCbsBrl).toBe('9.00');
    expect(result.calcIbsBrl).toBe('1.00');
  });

  it('mantém fallback de vCBS/vIBS direto em gIBSCBS', () => {
    const parsed = parseFiscalXml(
      buildRealNfeXml({
        accessKey44: KEY_A,
        legacyDirect: true,
        vCbs: '9.00',
        vIbsUf: '0.70',
        vIbsMun: '0.30',
      }),
    );
    expect(parsed.items[0]?.declaredCbsBrl).toBe('9.00');
    expect(parsed.items[0]?.declaredIbsBrl).toBe('1.00');
  });
});

describe('parseFiscalXml — N3 enviNFe e rejeição estrutural', () => {
  it('parseia envelope <enviNFe><NFe>...</NFe></enviNFe>', () => {
    const parsed = parseFiscalXml(
      buildRealNfeXml({ accessKey44: KEY_A, envelope: 'enviNFe' }),
    );
    expect(parsed.accessKey44).toBe(KEY_A);
    expect(parsed.items[0]?.declaredCbsBrl).toBe('9.00');
    expect(parsed.items[0]?.declaredIbsBrl).toBe('1.00');
  });

  it('extrai múltiplos <NFe> dentro de <enviNFe>', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <idLote>1</idLote>
  <NFe>
    <infNFe Id="NFe${KEY_A}" versao="4.00">
      <ide><mod>55</mod><dhEmi>2026-01-15T10:00:00-03:00</dhEmi></ide>
      <emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT></emit>
      <det nItem="1">
        <prod><xProd>A</xProd><NCM>01012100</NCM><CFOP>5102</CFOP><qCom>1</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
        <imposto>${buildOfficialIbscbsBlock({ vCbs: '9.00', vIbsUf: '0.60', vIbsMun: '0.40' })}</imposto>
      </det>
      <total><ICMSTot><vNF>1000.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>
  <NFe>
    <infNFe Id="NFe${KEY_C}" versao="4.00">
      <ide><mod>55</mod><dhEmi>2026-01-15T11:00:00-03:00</dhEmi></ide>
      <emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT></emit>
      <det nItem="1">
        <prod><xProd>B</xProd><NCM>01012100</NCM><CFOP>5102</CFOP><qCom>1</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
        <imposto>${buildOfficialIbscbsBlock({ vCbs: '9.00', vIbsUf: '0.60', vIbsMun: '0.40' })}</imposto>
      </det>
      <total><ICMSTot><vNF>1000.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>
</enviNFe>`;
    const docs = parseFiscalXmlDocuments(xml);
    expect(docs).toHaveLength(2);
    expect(docs.map((d) => d.accessKey44).sort()).toEqual([KEY_A, KEY_C].sort());
  });

  it('rejeita XML sem infNFe', () => {
    expect(() =>
      parseFiscalXml(`<?xml version="1.0"?><NFe><ide><mod>55</mod></ide></NFe>`),
    ).toThrow(/sem infNFe/i);
  });

  it('rejeita XML sem chave válida de 44 dígitos (nunca fabrica 000…0)', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe versao="4.00">
      <ide><cUF>35</cUF><cNF>123</cNF><mod>55</mod><dhEmi>2026-01-15T10:00:00-03:00</dhEmi></ide>
      <emit><CNPJ>11222333000181</CNPJ><CRT>3</CRT></emit>
      <det nItem="1">
        <prod><xProd>X</xProd><NCM>01012100</NCM><CFOP>5102</CFOP><qCom>1</qCom><vUnCom>1.00</vUnCom><vProd>1.00</vProd></prod>
      </det>
      <total><ICMSTot><vNF>1.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>
</nfeProc>`;
    expect(() => parseFiscalXml(xml)).toThrow(/chave de acesso inválida/i);
    expect(() => parseFiscalXml(xml)).not.toThrow(/00000000000000000000000000000000000000000000/);
  });
});
