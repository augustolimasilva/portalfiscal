/**
 * Traduz mensagens padrão do Zod para português (QA E2E #67 item 3).
 * Mensagens já customizadas em PT são preservadas.
 */
export function translateZodIssueMessage(message: string): string {
  if (message === 'Required') {
    return 'Campo obrigatório';
  }
  if (/^Invalid enum value/i.test(message)) {
    return 'Valor inválido para o enumerado';
  }
  if (/Unrecognized key\(s\)/i.test(message)) {
    const keys =
      message
        .match(/'([^']+)'/g)
        ?.map((k) => k.replace(/'/g, ''))
        .join(', ') ?? '';
    return keys.length > 0
      ? `Campo(s) não permitido(s): ${keys}`
      : 'Campo(s) não permitido(s) no objeto';
  }
  if (/at least 1 character/i.test(message)) {
    return 'Informe ao menos 1 caractere';
  }
  if (/at least \d+ character/i.test(message)) {
    return 'Texto abaixo do tamanho mínimo';
  }
  if (/at most \d+ character/i.test(message)) {
    return 'Texto acima do tamanho máximo';
  }
  if (/at least 1 element/i.test(message)) {
    return 'Informe ao menos 1 item';
  }
  if (/Expected string/i.test(message)) {
    return 'Valor deve ser texto';
  }
  if (/Expected number/i.test(message)) {
    return 'Valor deve ser numérico';
  }
  if (/Expected boolean/i.test(message)) {
    return 'Valor deve ser booleano';
  }
  if (/Expected array/i.test(message)) {
    return 'Valor deve ser uma lista';
  }
  if (/Invalid uuid/i.test(message)) {
    return 'UUID inválido';
  }
  if (/Invalid email/i.test(message)) {
    return 'E-mail inválido';
  }
  if (/Invalid input/i.test(message)) {
    return 'Entrada inválida';
  }
  return message;
}
