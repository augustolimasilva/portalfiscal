import { describe, expect, it } from 'vitest';

import { percentUiToApiFraction } from './rate-units';

describe('percentUiToApiFraction', () => {
  it('converte IBS 0,1% e redução 0,04% para fração inequívoca', () => {
    expect(percentUiToApiFraction('0.1')).toBe('0.001');
    expect(percentUiToApiFraction('0.04')).toBe('0.0004');
    expect(percentUiToApiFraction('0,1')).toBe('0.001');
  });

  it('converte CBS e demais alíquotas > 1% para fração', () => {
    expect(percentUiToApiFraction('10.4')).toBe('0.104');
    expect(percentUiToApiFraction('8.8')).toBe('0.088');
    expect(percentUiToApiFraction('4.16')).toBe('0.0416');
    expect(percentUiToApiFraction('9.25')).toBe('0.0925');
    expect(percentUiToApiFraction('18')).toBe('0.18');
    expect(percentUiToApiFraction('27.25')).toBe('0.2725');
  });
});
