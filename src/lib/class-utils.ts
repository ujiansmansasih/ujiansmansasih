type JenjangKelas = 'X' | 'XI' | 'XII';

const JENJANG_PRIORITY: Record<JenjangKelas, number> = {
  X: 0,
  XI: 1,
  XII: 2,
};

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

export function normalizeClassToken(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^kelas\s+/i, '')
    .toUpperCase();
}

export function parseClassCsv(raw: unknown): string[] {
  return uniqueStrings(
    String(raw ?? '')
      .split(',')
      .map((part) => normalizeClassToken(part))
      .filter(Boolean)
  );
}

export function extractJenjangKelas(raw: unknown): JenjangKelas | '' {
  const value = normalizeClassToken(raw);
  if (!value) return '';

  const exact = value.match(/^(XII|XI|X)$/i);
  if (exact) return exact[1].toUpperCase() as JenjangKelas;

  const prefixSeparated = value.match(/^(XII|XI|X)(?=$|[\s\-_/\.])/i);
  if (prefixSeparated) return prefixSeparated[1].toUpperCase() as JenjangKelas;

  const wordMatch = value.match(/\b(XII|XI|X)\b/i);
  if (wordMatch) return wordMatch[1].toUpperCase() as JenjangKelas;

  const startsWithRoman = value.match(/^(XII|XI|X)/i);
  if (startsWithRoman) return startsWithRoman[1].toUpperCase() as JenjangKelas;

  return '';
}

export function isJenjangClass(raw: unknown): boolean {
  const value = normalizeClassToken(raw);
  const jenjang = extractJenjangKelas(value);
  return Boolean(jenjang) && value === jenjang;
}

export function toJenjangClassLabel(raw: unknown): string {
  const first = parseClassCsv(raw)[0] || normalizeClassToken(raw);
  if (!first) return '';
  const jenjang = extractJenjangKelas(first);
  return jenjang || first;
}

export function areClassTokensCompatible(leftRaw: unknown, rightRaw: unknown): boolean {
  const left = normalizeClassToken(leftRaw);
  const right = normalizeClassToken(rightRaw);
  if (!left || !right) return false;
  if (left === right) return true;

  const leftJenjang = extractJenjangKelas(left);
  const rightJenjang = extractJenjangKelas(right);
  if (!leftJenjang || !rightJenjang || leftJenjang !== rightJenjang) return false;

  // Kompatibel jika salah satunya bersifat jenjang umum (X/XI/XII).
  return isJenjangClass(left) || isJenjangClass(right);
}

export function matchesClassFilter(rowKelasRaw: unknown, filterKelasRaw: unknown): boolean {
  const filters = parseClassCsv(filterKelasRaw);
  if (filters.length === 0) return true;

  const rowClasses = parseClassCsv(rowKelasRaw);
  if (rowClasses.length === 0) return false;

  return filters.some((filterClass) =>
    rowClasses.some((rowClass) => areClassTokensCompatible(rowClass, filterClass))
  );
}

function sortClassLabels(labels: string[]): string[] {
  return [...labels].sort((aRaw, bRaw) => {
    const a = normalizeClassToken(aRaw);
    const b = normalizeClassToken(bRaw);

    const aJenjang = extractJenjangKelas(a);
    const bJenjang = extractJenjangKelas(b);
    const aRank = aJenjang ? JENJANG_PRIORITY[aJenjang] : 99;
    const bRank = bJenjang ? JENJANG_PRIORITY[bJenjang] : 99;
    if (aRank !== bRank) return aRank - bRank;

    const aIsJenjang = isJenjangClass(a);
    const bIsJenjang = isJenjangClass(b);
    if (aIsJenjang !== bIsJenjang) return aIsJenjang ? -1 : 1;

    const aSuffix = aJenjang ? a.replace(/^XII|^XI|^X/, '').replace(/^[\s\-_/\.]+/, '') : a;
    const bSuffix = bJenjang ? b.replace(/^XII|^XI|^X/, '').replace(/^[\s\-_/\.]+/, '') : b;
    const suffixCmp = aSuffix.localeCompare(bSuffix, 'id', { sensitivity: 'base' });
    if (suffixCmp !== 0) return suffixCmp;

    return a.localeCompare(b, 'id', { sensitivity: 'base' });
  });
}

export function buildClassOptionsWithJenjang(rawList: string[]): string[] {
  const base = parseClassCsv(rawList.join(','));
  const specific = base.filter((item) => !isJenjangClass(item));
  if (specific.length > 0) {
    return sortClassLabels(uniqueStrings(specific));
  }
  return sortClassLabels(uniqueStrings(base));
}

export function buildJenjangClassOptions(rawList: string[]): string[] {
  const base = parseClassCsv(rawList.join(','));
  const jenjang = uniqueStrings(base.map((item) => extractJenjangKelas(item)).filter(Boolean) as string[]);
  if (jenjang.length > 0) return sortClassLabels(jenjang);
  return sortClassLabels(base);
}

