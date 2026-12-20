import { describe, expect, it } from 'vitest';

import { parseFiscalXml } from './xml-parser';

const VALID_SIMULADO = `
<nfeSimulado>
  <accessKey44>35260112345678000195550010000000011000000001</accessKey44>
  <item>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <xProd>Item</xProd>
  </item>
</nfeSimulado>`;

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
  });
});
