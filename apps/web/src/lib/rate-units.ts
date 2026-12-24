/**
 * Converte percentual exibido na UI para a fração esperada pelos endpoints
 * que usam `normalizeRateInput` / `|x|<=1 ⇒ fração` (ex.: pricing IBS 0,1% → 0.001).
 *
 * A UI continua mostrando o percentual; só o payload da API muda.
 */
export function percentUiToApiFraction(percentUi: string): string {
  const text = percentUi.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    return percentUi;
  }

  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [intRaw, fracRaw = ''] = unsigned.split('.');
  const intPart = intRaw || '0';
  // Dividir por 100 = deslocar o ponto duas casas à esquerda.
  const digits = `${intPart}${fracRaw}`.replace(/^0+(?=\d)/, '') || '0';
  const shift = fracRaw.length + 2;
  const padded = digits.padStart(shift + 1, '0');
  const whole = padded.slice(0, padded.length - shift) || '0';
  const fraction = padded.slice(padded.length - shift).replace(/0+$/, '');
  const result = fraction.length > 0 ? `${whole}.${fraction}` : whole;
  return negative ? `-${result}` : result;
}
