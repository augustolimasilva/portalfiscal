import type { ClassificationCandidate } from '../ai.types';

export type CatalogTableRow = {
  tableKind: string;
  code: string;
  parentCode: string | null;
  description: string;
  legalBasisRef: string | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

export function isEffectiveOn(row: CatalogTableRow, onDate: Date): boolean {
  const day = startOfUtcDay(onDate);
  if (row.effectiveFrom.getTime() > day.getTime()) {
    return false;
  }
  if (row.effectiveTo && row.effectiveTo.getTime() < day.getTime()) {
    return false;
  }
  return true;
}

export function competenceToDate(competence: string | undefined): Date {
  if (competence && /^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) {
    return new Date(`${competence}-01T00:00:00.000Z`);
  }
  return startOfUtcDay(new Date());
}

export function buildClosedCandidates(input: {
  rows: CatalogTableRow[];
  ncm: string;
  onDate: Date;
}): {
  candidates: ClassificationCandidate[];
  legalBasisRefs: string[];
} {
  const effective = input.rows.filter((row) => isEffectiveOn(row, input.onDate));
  const ncmRow = effective.find(
    (row) => row.tableKind === 'NCM' && row.code === input.ncm,
  );
  if (!ncmRow) {
    return { candidates: [], legalBasisRefs: collectLegalBasis(effective) };
  }

  const cstCodes = new Set(
    effective.filter((row) => row.tableKind === 'CST').map((row) => row.code),
  );

  const candidates: ClassificationCandidate[] = [];
  for (const row of effective) {
    if (row.tableKind !== 'CCLASSTRIB') {
      continue;
    }
    const cst = row.parentCode ?? '';
    if (!cst || (cstCodes.size > 0 && !cstCodes.has(cst))) {
      continue;
    }
    candidates.push({
      cst,
      cclasstrib: row.code,
      description: row.description,
      legalBasisRef: row.legalBasisRef,
    });
  }

  return {
    candidates,
    legalBasisRefs: collectLegalBasis(effective),
  };
}

export function legalBasisExists(
  ref: string,
  legalBasisRefs: string[],
): boolean {
  const needle = normalizeLegal(ref);
  return legalBasisRefs.some((item) => normalizeLegal(item) === needle);
}

export function toCatalogRows(
  rows: Array<{
    tableKind: string;
    code: string;
    parentCode: string | null;
    description: string;
    legalBasisRef: string | null;
    effectiveFrom: Date;
    effectiveTo: Date | null;
  }>,
): CatalogTableRow[] {
  return rows;
}

function collectLegalBasis(rows: CatalogTableRow[]): string[] {
  const refs = new Set<string>();
  for (const row of rows) {
    if (row.tableKind === 'LEGAL_BASIS') {
      refs.add(row.code);
      refs.add(row.description);
      if (row.legalBasisRef) {
        refs.add(row.legalBasisRef);
      }
    }
    if (row.legalBasisRef) {
      refs.add(row.legalBasisRef);
    }
  }
  return [...refs];
}

function normalizeLegal(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
