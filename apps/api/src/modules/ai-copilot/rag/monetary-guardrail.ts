/**
 * Impede que a LLM altere valores determinísticos em R$ ou %.
 * Extrai literais numéricos do texto gerado e exige que cada valor monetário
 * ou percentual já exista no conjunto oficial recebido do motor.
 */
export function extractDeterministicNumbers(source: unknown): Set<string> {
  const found = new Set<string>();
  walk(source, found);
  return found;
}

export function findDivergentMoneyOrPercent(
  llmText: string,
  allowed: Set<string>,
): string[] {
  const divergences: string[] = [];
  const money = llmText.matchAll(/R\$\s*([\d.]+,\d{2}|\d+(?:[.,]\d+)?)/gi);
  for (const match of money) {
    const normalized = normalizeNumberToken(match[1] ?? '');
    if (normalized && !allowedHas(allowed, normalized)) {
      divergences.push(`R$ ${match[1]}`);
    }
  }
  const percents = llmText.matchAll(/(-?\d+(?:[.,]\d+)?)\s*%/g);
  for (const match of percents) {
    const normalized = normalizeNumberToken(match[1] ?? '');
    if (normalized && !allowedHas(allowed, normalized)) {
      divergences.push(`${match[1]}%`);
    }
  }
  return divergences;
}

export function collectLlmOutputText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => collectLlmOutputText(item)).join('\n');
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>)
      .map((item) => collectLlmOutputText(item))
      .join('\n');
  }
  return '';
}

function walk(value: unknown, found: Set<string>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    found.add(normalizeNumberToken(String(value)));
    found.add(normalizeNumberToken(value.toFixed(2)));
    return;
  }
  if (typeof value === 'string') {
    const tokens = value.matchAll(/-?\d+(?:[.,]\d+)?/g);
    for (const match of tokens) {
      const normalized = normalizeNumberToken(match[0] ?? '');
      if (normalized) {
        found.add(normalized);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walk(item, found);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      walk(nested, found);
    }
  }
}

function allowedHas(allowed: Set<string>, token: string): boolean {
  if (allowed.has(token)) {
    return true;
  }
  const asFixed = Number(token).toFixed(2);
  return allowed.has(asFixed);
}

function normalizeNumberToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  let normalized = trimmed;
  if (trimmed.includes(',') && trimmed.includes('.')) {
    normalized = trimmed.replace(/\./g, '').replace(',', '.');
  } else if (trimmed.includes(',')) {
    normalized = trimmed.replace(',', '.');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return '';
  }
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}
