/** Remove tudo que não for dígito (útil para CNPJ). */
export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

/** Máscara visual de CNPJ: 00.000.000/0000-00 */
export function formatCnpj(value: string): string {
  const digits = digitsOnly(value).slice(0, 14);
  const parts = [
    digits.slice(0, 2),
    digits.slice(2, 5),
    digits.slice(5, 8),
    digits.slice(8, 12),
    digits.slice(12, 14),
  ];

  let result = parts[0] ?? '';
  if (digits.length > 2) result += `.${parts[1]}`;
  if (digits.length > 5) result += `.${parts[2]}`;
  if (digits.length > 8) result += `/${parts[3]}`;
  if (digits.length > 12) result += `-${parts[4]}`;
  return result;
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
