import { areClassTokensCompatible, parseClassCsv } from '@/lib/class-utils';

function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function uniq(values: string[]): string[] {
  return Array.from(new Set(values));
}

export function parseCsvList(raw: unknown): string[] {
  return uniq(
    String(raw ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

export type GuruScope = {
  subject: string;
  subjectNorm: string;
  kelas: string[];
  kelasNorm: string[];
  allowAnyClass: boolean; // kompatibilitas assignment lama: "Mapel" tanpa ":Kelas"
};

function parseInlineClassList(raw: string): string[] {
  return uniq(
    String(raw || '')
      .split(/[|;/]+/)
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function subjectMatches(scopeSubjectNorm: string, targetSubjectNorm: string): boolean {
  if (!scopeSubjectNorm || !targetSubjectNorm) return false;
  if (scopeSubjectNorm === targetSubjectNorm) return true;
  return scopeSubjectNorm.includes(targetSubjectNorm) || targetSubjectNorm.includes(scopeSubjectNorm);
}

function kelasMatches(scope: GuruScope, targetKelasRaw: unknown): boolean {
  if (scope.allowAnyClass) return true;
  if (scope.kelas.length === 0) return false;
  const kelasTarget = parseClassCsv(targetKelasRaw);
  if (kelasTarget.length === 0) return false;
  return kelasTarget.some((kelas) =>
    scope.kelas.some((scopeKelas) => areClassTokensCompatible(scopeKelas, kelas))
  );
}

export function parseGuruScopes(raw: unknown): GuruScope[] {
  const chunks = parseCsvList(raw);
  const map = new Map<string, GuruScope>();

  for (const chunk of chunks) {
    const [subjectPart, ...kelasParts] = String(chunk).split(':');
    const subject = String(subjectPart || '').trim();
    const subjectNorm = normalizeText(subject);
    if (!subjectNorm || subjectNorm === '-') continue;

    const kelasText = kelasParts.join(':').trim();
    const kelasList = kelasText ? parseInlineClassList(kelasText) : [];
    const allowAnyClass = kelasList.length === 0;
    const kelasNorm = kelasList.map((value) => normalizeText(value));

    const existing = map.get(subjectNorm);
    if (!existing) {
      map.set(subjectNorm, {
        subject,
        subjectNorm,
        kelas: kelasList,
        kelasNorm,
        allowAnyClass,
      });
      continue;
    }

    if (existing.allowAnyClass || allowAnyClass) {
      existing.allowAnyClass = true;
      existing.kelas = [];
      existing.kelasNorm = [];
      continue;
    }

    existing.kelas = uniq([...existing.kelas, ...kelasList]);
    existing.kelasNorm = uniq([...existing.kelasNorm, ...kelasNorm]);
  }

  return Array.from(map.values());
}

export function canGuruAccessScope(
  guruScopeRaw: unknown,
  subjectRaw: unknown,
  kelasRaw: unknown
): boolean {
  const subjectNorm = normalizeText(subjectRaw);
  if (!subjectNorm) return false;

  const scopes = parseGuruScopes(guruScopeRaw);
  if (scopes.length === 0) return false;

  return scopes.some((scope) => subjectMatches(scope.subjectNorm, subjectNorm) && kelasMatches(scope, kelasRaw));
}

export function filterRowsByGuruScope<T>(
  rows: T[],
  guruScopeRaw: unknown,
  getSubject: (row: T) => unknown,
  getKelas: (row: T) => unknown
): T[] {
  const scopes = parseGuruScopes(guruScopeRaw);
  if (scopes.length === 0) return [];

  return rows.filter((row) => {
    const subjectNorm = normalizeText(getSubject(row));
    if (!subjectNorm) return false;
    return scopes.some((scope) => subjectMatches(scope.subjectNorm, subjectNorm) && kelasMatches(scope, getKelas(row)));
  });
}
