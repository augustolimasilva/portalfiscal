import { describe, expect, it } from 'vitest';

import { isBlockedIp, stripIpv6Brackets } from './ssrf-ip-filter';

describe('ssrf-ip-filter (QA PR #92 — B1/B2/O1/O2)', () => {
  it('O1 — bloqueia 192.88.99.0/24 (6to4 Relay Anycast)', () => {
    expect(isBlockedIp('192.88.99.0')).toBe(true);
    expect(isBlockedIp('192.88.99.1')).toBe(true);
    expect(isBlockedIp('192.88.99.255')).toBe(true);
    // Vizinhos fora da /24 continuam sob as demais regras (192.88.98/100 públicos).
    expect(isBlockedIp('192.88.98.1')).toBe(false);
    expect(isBlockedIp('192.88.100.1')).toBe(false);
  });

  it('B2 — IPv6 malformado → fail-closed (true)', () => {
    expect(isBlockedIp('2001:4860:::8888')).toBe(true);
    expect(isBlockedIp(':2001:4860:4860::8888')).toBe(true);
    expect(isBlockedIp('2001:4860:4860::8888:')).toBe(true);
    // `::` com 8 grupos explícitos (compressão vazia) → malformado.
    expect(isBlockedIp('2001:4860:4860:0::0:0:0:8888')).toBe(true);
    expect(isBlockedIp('1::2::3')).toBe(true);
    expect(isBlockedIp('::gggg')).toBe(true);
    expect(isBlockedIp('::10000:1')).toBe(true);
  });

  it('O2 — NAT64 local 64:ff9b:1::/48 com u≠0 → fail-closed', () => {
    expect(isBlockedIp('64:ff9b:1:7f00:0100:100::')).toBe(true);
    // u=0 continua extraindo e aplicando isBlockedIpv4 (127.0.0.1).
    expect(isBlockedIp('64:ff9b:1:7f00:0:100::')).toBe(true);
  });

  it('B1 — octetos não canônicos / malformados IPv4 → fail-closed', () => {
    expect(isBlockedIp('0177.0.0.1')).toBe(true);
    expect(isBlockedIp('012.0.0.1')).toBe(true);
    expect(isBlockedIp('1..1.1')).toBe(true);
    expect(isBlockedIp('1.2.3.')).toBe(true);
    expect(isBlockedIp('8. 8.8.8')).toBe(true);
    expect(isBlockedIp('::ffff:012.0.0.1')).toBe(true);
  });

  it('não-regressão — 192.0.0.0/16 mantido', () => {
    expect(isBlockedIp('192.0.0.1')).toBe(true);
    expect(isBlockedIp('192.0.1.1')).toBe(true);
    expect(isBlockedIp('::ffff:192.0.1.1')).toBe(true);
    expect(isBlockedIp('2002:c000:101::')).toBe(true);
  });

  it('não-regressão — IPv4/IPv6 públicos e formas embutidas públicas', () => {
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('93.184.216.34')).toBe(false);
    expect(isBlockedIp('2002:0808:0808::')).toBe(false);
    expect(isBlockedIp('64:ff9b::808:808')).toBe(false);
    expect(isBlockedIp('64:ff9b:1:808:8:800::')).toBe(false);
    expect(isBlockedIp('::ffff:8.8.8.8')).toBe(false);
    expect(isBlockedIp('0:0:0:0:0:ffff:808:808')).toBe(false);
    expect(isBlockedIp('::ffff:0:808:808')).toBe(false);
    expect(isBlockedIp('2001:0:4136:e378:8000:63bf:f7f7:f7f7')).toBe(false);
    expect(isBlockedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('não-regressão — casos literais bloqueados do corpo final', () => {
    expect(isBlockedIp('0:0:0:0:0:ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('64:ff9b::7f00:1')).toBe(true);
    expect(isBlockedIp('2002:7f00:1::')).toBe(true);
    expect(isBlockedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
    expect(isBlockedIp('fc00::1')).toBe(true);
    expect(isBlockedIp('2001:db8::1')).toBe(true);
  });

  it('stripIpv6Brackets e zona', () => {
    expect(stripIpv6Brackets('[::1]')).toBe('::1');
    expect(isBlockedIp('[0:0:0:0:0:FFFF:7F00:1%25eth0]')).toBe(true);
    expect(isBlockedIp('0:0:0:0:0:FFFF:7F00:1%eth0')).toBe(true);
  });
});
