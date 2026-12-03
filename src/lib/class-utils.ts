type JenjangKelas = 'X' | 'XI' | 'XII';

const JENJANG_PRIORITY: Record<JenjangKelas, number> = {
  X: 0,
  XI: 1,
  XII: 2,
};

/**
 * Pemetaan alias nama kelas lama ke nama kelas baru tanpa mengubah data tersimpan di database.
 * - "XII-IPA" -> "XII-A1"
 * - "XII-IPS" -> "XII-A2"
 */
const CLASS_ALIAS_CANONICAL_MAP: Record<string, string> = {
  'XII-IPA': 'XII-A1',
  'XII IPA': 'XII-A1',
  'XII_IPA': 'XII-A1',
  'XIIIPA': 'XII-A1',
  'XII-A1': 'XII-A1',
  'XII A1': 'XII-A1',
  'XII_A1': 'XII-A1',
  'XIIA1': 'XII-A1',
  'XII-IPS': 'XII-A2',
  'XII IPS': 'XII-A2',
  'XII_IPS': 'XII-A2',
  'XIIIPS': 'XII-A2',
  'XII-A2': 'XII-A2',
  'XII A2': 'XII-A2',
  'XII_A2': 'XII-A2',
  'XIIA2': 'XII-A2',
};

const CLASS_QUERY_EXPANSIONS: Record<string, string[]> = {
  'XII-A1': ['XII-A1', 'XII-IPA', 'XII IPA', 'XII_IPA', 'XII A1'],
  'XII-A2': ['XII-A2', 'XII-IPS', 'XII IPS', 'XII_IPS', 'XII A2'],
};

/**
 * Kelas khusus pemecahan dari XII-A untuk mapel pilihan yang berbeda (bukan rombel reguler).
 */
const SPECIAL_SPLIT_CLASS_SET = new Set<string>(['XII-A1', 'XII-A2']);

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function normalizeRawUpper(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^kelas\s+/i, '')
    .toUpperCase();
}

export function resolveClassAliasToken(upperNormalized: string): string {
  return CLASS_ALIAS_CANONICAL_MAP[upperNormalized] || upperNormalized;
}

export function normalizeClassToken(raw: unknown): string {
  const upper = normalizeRawUpper(raw);
  if (!upper) return '';
  return resolveClassAliasToken(upper);
}

/**
 * Mengubah satu token kelas untuk kebutuhan tampilan UI/ekspor tanpa memodifikasi DB.
 */
export function formatClassTokenDisplay(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === '-') return trimmed;
  const upper = normalizeRawUpper(trimmed);
  const aliased = CLASS_ALIAS_CANONICAL_MAP[upper];
  if (aliased) return aliased;
  return trimmed;
}

/**
 * Mengubah daftar kelas dipisahkan koma (misal "XII-A, XII-IPA") untuk tampilan UI/ekspor.
 */
export function formatClassCsvDisplay(raw: unknown, separator = ', '): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === '-') return trimmed;
  const parts = trimmed
    .split(',')
    .map((part) => formatClassTokenDisplay(part))
    .filter(Boolean);
  if (parts.length === 0) return trimmed;
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const part of parts) {
    const key = normalizeClassToken(part) || part.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(part);
  }
  return deduped.join(separator);
}

/**
 * Mengubah string assignment Guru ("Fisika:XII-IPA,Kimia:XII-IPS") untuk tampilan UI/ekspor.
 */
export function formatGuruAssignmentDisplay(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed === '-') return trimmed;
  if (!trimmed.includes(':')) {
    return formatClassCsvDisplay(trimmed, ',');
  }
  const chunks = trimmed
    .split(',')
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  const formattedChunks = chunks.map((chunk) => {
    const colonIdx = chunk.indexOf(':');
    if (colonIdx === -1) return formatClassTokenDisplay(chunk);
    const subject = chunk.slice(0, colonIdx).trim();
    const kelasPart = chunk.slice(colonIdx + 1).trim();
    if (!subject || !kelasPart) return chunk;
    const formattedKelas = kelasPart
      .split(/([|;/]+)/)
      .map((seg) => (/^[|;/]+$/.test(seg) ? seg : formatClassTokenDisplay(seg)))
      .join('');
    return `${subject}:${formattedKelas}`;
  });
  return uniqueStrings(formattedChunks).join(',');
}

/**
 * Mengembalikan seluruh variasi penulisan yang setara di database untuk kebutuhan query `.in('kelas', ...)`.
 */
export function expandClassQueryAliases(raw: unknown): string[] {
  const trimmed = String(raw ?? '').trim();
  const canonical = normalizeClassToken(trimmed);
  if (!canonical) return [];
  const expanded = CLASS_QUERY_EXPANSIONS[canonical] || [];
  return uniqueStrings([trimmed, canonical, ...expanded].filter(Boolean));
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

export function isSpecialSplitClass(raw: unknown): boolean {
  const value = normalizeClassToken(raw);
  return Boolean(value) && SPECIAL_SPLIT_CLASS_SET.has(value);
}

export function isRegularRombelClass(raw: unknown): boolean {
  const value = normalizeClassToken(raw);
  return Boolean(value) && value !== '-' && !isJenjangClass(value) && !isSpecialSplitClass(value);
}

export function filterRegularRombelClasses(rawList: unknown[]): string[] {
  const tokens = parseClassCsv(rawList.map((item) => String(item ?? '')).join(','));
  return sortClassLabels(uniqueStrings(tokens.filter((token) => isRegularRombelClass(token))));
}

export function countRegisteredRombelClasses(rawList: unknown[]): number {
  return filterRegularRombelClasses(rawList).length;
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

export function sortClassLabels(labels: string[]): string[] {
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
    const suffixCmp = aSuffix.localeCompare(bSuffix, 'id', { numeric: true, sensitivity: 'base' });
    if (suffixCmp !== 0) return suffixCmp;

    return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
  });
}

export function formatClassListDisplay(rawList: unknown[]): string[] {
  const formatted = rawList
    .map((item) => formatClassTokenDisplay(item))
    .filter((item) => Boolean(item) && item !== '-');
  const dedupedMap = new Map<string, string>();
  for (const item of formatted) {
    const key = normalizeClassToken(item) || item.toUpperCase();
    if (!dedupedMap.has(key)) dedupedMap.set(key, item);
  }
  return sortClassLabels(Array.from(dedupedMap.values()));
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
