import type { PiiContext } from './ai.types';

const ACCESS_KEY_RE = /\b\d{44}\b/g;
const CNPJ_FORMATTED_RE = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g;
const CPF_FORMATTED_RE = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const EMAIL_RE =
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE =
  /(?:\+55\s*)?(?:\(?\d{2}\)?\s+)(?:9\s*)?\d{4,5}[-\s]?\d{4}\b|(?:\+55\s*)?\(?\d{2}\)?\s*9\d{4}-\d{4}\b|\b\d{2}9\d{8}\b|\b\d{4,5}-\d{4}\b/g;
/** CEP só com hífen ou prefixo explícito — 8 dígitos de NCM não são endereço. */
const CEP_HYPHEN_RE = /\b\d{5}-\d{3}\b/g;
const CEP_PREFIX_RE = /\bCEP[:\s-]*\d{5}-?\d{3}\b/gi;
const STREET_RE =
  /\b(?:rua|r\.|avenida|av\.|alameda|travessa|rodovia|estrada|pra[cç]a)\s+[^,;|\n\]}]{3,80}/gi;
const COMPANY_SUFFIX_RE =
  /\b(?:[\p{L}\p{N}][\p{L}\p{N}.'&/-]*\s+){0,6}[\p{L}\p{N}][\p{L}\p{N}.'&/-]*\s+(?:LTDA\.?|S\/A|S\.A\.?|MEI|EIRELI|EPP)\b/giu;
const CNPJ_DIGITS_RE = /\b\d{14}\b/g;
const CPF_DIGITS_RE = /\b\d{11}\b/g;

const FISCAL_STRUCTURAL_KEYS = new Set([
  'ncm',
  'cfop',
  'cst',
  'cclasstrib',
  'cClassTrib',
  'chosenCst',
  'chosenCclasstrib',
  'declaredCst',
  'declaredCclasstrib',
]);

const MASK = {
  accessKey: '[CHAVE_ACESSO]',
  cnpj: '[CNPJ]',
  cpf: '[CPF]',
  email: '[EMAIL]',
  phone: '[TELEFONE]',
  address: '[ENDERECO]',
  company: '[RAZAO_SOCIAL]',
  person: '[NOME_PF]',
} as const;

export function stripPiiFromText(input: string, context: PiiContext = {}): string {
  let text = input;

  text = text.replace(ACCESS_KEY_RE, MASK.accessKey);
  text = text.replace(CNPJ_FORMATTED_RE, MASK.cnpj);
  text = text.replace(CPF_FORMATTED_RE, MASK.cpf);
  text = text.replace(EMAIL_RE, MASK.email);
  text = text.replace(CNPJ_DIGITS_RE, MASK.cnpj);
  text = text.replace(CPF_DIGITS_RE, MASK.cpf);
  text = text.replace(PHONE_RE, MASK.phone);
  text = text.replace(CEP_PREFIX_RE, MASK.address);
  text = text.replace(CEP_HYPHEN_RE, MASK.address);
  text = text.replace(STREET_RE, MASK.address);
  text = text.replace(COMPANY_SUFFIX_RE, MASK.company);

  for (const address of context.addresses ?? []) {
    text = replaceLiteral(text, address, MASK.address);
  }
  for (const company of context.companyNames ?? []) {
    text = replaceLiteral(text, company, MASK.company);
  }
  for (const person of context.personNames ?? []) {
    text = replaceLiteral(text, person, MASK.person);
  }

  return text;
}

export function stripPiiFromUnknown(
  value: unknown,
  context: PiiContext = {},
): unknown {
  if (typeof value === 'string') {
    return stripPiiFromText(value, context);
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripPiiFromUnknown(item, context));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, nested]) => {
        if (FISCAL_STRUCTURAL_KEYS.has(key) && typeof nested === 'string') {
          return [key, nested];
        }
        return [key, stripPiiFromUnknown(nested, context)];
      },
    );
    return Object.fromEntries(entries);
  }
  return value;
}

export function containsRawPii(text: string, samples: string[]): boolean {
  return samples.some((sample) => sample.length > 0 && text.includes(sample));
}

function replaceLiteral(haystack: string, needle: string, replacement: string): string {
  const trimmed = needle.trim();
  if (trimmed.length < 3) {
    return haystack;
  }
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return haystack.replace(new RegExp(escaped, 'gi'), replacement);
}
