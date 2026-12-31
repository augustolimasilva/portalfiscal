import { describe, expect, it } from 'vitest';

import { APP_NAV_ITEMS, navItemsForRole } from './nav';

describe('nav', () => {
  it('rotula plano como Plano e assinatura', () => {
    const plano = APP_NAV_ITEMS.find((item) => item.href === '/app/plano');
    expect(plano?.label).toBe('Plano e assinatura');
  });

  it('esconde itens exclusivos do Dono para analista', () => {
    const items = navItemsForRole('FISCAL_ANALYST');
    expect(items.some((item) => item.href === '/app/plano')).toBe(false);
  });
});
