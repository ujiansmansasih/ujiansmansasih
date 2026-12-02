import { normalizeQuestionText } from './question-match';

export type DuplicateCheckMode = 'exact' | 'content';

export interface DuplicateCheckableQuestion {
  bank_id: string;
  subject?: string;
  kelas?: string;
  type?: string;
  content?: unknown;
  image_url?: unknown;
  options?: unknown;
  correct_answer?: unknown;
  point?: number;
  created_at?: string;
  created_by?: string;
  jenis_ujian?: string;
}

export interface DuplicateQuestionGroup<T extends DuplicateCheckableQuestion = DuplicateCheckableQuestion> {
  key: string;
  subject: string;
  kelas: string;
  type: string;
  jenisUjian: string;
  previewText: string;
  hasImage: boolean;
  items: T[];
}

export interface DuplicateAnalysisResult<T extends DuplicateCheckableQuestion = DuplicateCheckableQuestion> {
  groups: DuplicateQuestionGroup<T>[];
  totalGroups: number;
  totalItems: number;
  totalExtraCount: number;
}

function normalizeOptionsForKey(rawOptions: unknown): string {
  if (rawOptions === null || rawOptions === undefined) return '';
  let parsed: unknown = rawOptions;
  if (typeof rawOptions === 'string') {
    const trimmed = rawOptions.trim();
    if (!trimmed || trimmed === '[]') return '';
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return normalizeQuestionText(trimmed);
    }
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return '';
    const normalized = parsed.map((item) => {
      if (typeof item === 'string') return normalizeQuestionText(item);
      if (item && typeof item === 'object') {
        const entries = Object.entries(item as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, typeof v === 'string' ? normalizeQuestionText(v) : v]);
        return Object.fromEntries(entries);
      }
      return item;
    });
    return JSON.stringify(normalized);
  }

  if (typeof parsed === 'object') {
    return JSON.stringify(parsed);
  }

  return normalizeQuestionText(parsed);
}

function getQuestionSignature(
  q: DuplicateCheckableQuestion,
  mode: DuplicateCheckMode
): { signature: string; previewText: string; hasImage: boolean } {
  const cleanText = normalizeQuestionText(q.content);
  const imageUrl = String(q.image_url || '').trim();
  const normOptions = normalizeOptionsForKey(q.options);
  const hasImage = imageUrl.length > 0;

  if (!cleanText && !hasImage && !normOptions) {
    return { signature: '', previewText: '', hasImage: false };
  }

  const contentPart = `txt:${cleanText}|img:${imageUrl}`;
  const signature = mode === 'exact' ? `${contentPart}|opt:${normOptions}` : contentPart;

  const previewText = cleanText
    ? cleanText.slice(0, 140)
    : hasImage
    ? '[Soal berbasis gambar]'
    : '[Soal tanpa teks]';

  return { signature, previewText, hasImage };
}

export function findDuplicateQuestionGroups<T extends DuplicateCheckableQuestion>(
  questions: T[],
  options: {
    mode?: DuplicateCheckMode;
    ignorePeriod?: boolean;
    defaultJenisUjian?: string;
  } = {}
): DuplicateAnalysisResult<T> {
  const mode: DuplicateCheckMode = options.mode ?? 'exact';
  const ignorePeriod = Boolean(options.ignorePeriod);
  const defaultJenisUjian = String(options.defaultJenisUjian || '').trim();

  const bucket = new Map<
    string,
    {
      subject: string;
      kelas: string;
      type: string;
      jenisUjian: string;
      previewText: string;
      hasImage: boolean;
      items: T[];
    }
  >();

  for (const q of questions) {
    if (!q || !q.bank_id) continue;
    const { signature, previewText, hasImage } = getQuestionSignature(q, mode);
    if (!signature) continue;

    const subject = String(q.subject || '').trim();
    const kelas = String(q.kelas || '').trim();
    const type = String(q.type || '').trim();
    const jenisUjian = String(q.jenis_ujian || defaultJenisUjian || '').trim();

    const groupKey = [
      subject.toLowerCase(),
      kelas.toLowerCase(),
      ignorePeriod ? '*' : jenisUjian.toLowerCase(),
      type.toLowerCase(),
      signature,
    ].join('||');

    const existing = bucket.get(groupKey);
    if (existing) {
      existing.items.push(q);
    } else {
      bucket.set(groupKey, {
        subject,
        kelas,
        type,
        jenisUjian: ignorePeriod ? '' : jenisUjian,
        previewText,
        hasImage,
        items: [q],
      });
    }
  }

  const groups: DuplicateQuestionGroup<T>[] = [];
  for (const [key, entry] of bucket.entries()) {
    if (entry.items.length < 2) continue;

    const sortedItems = [...entry.items].sort((a, b) => {
      const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
      if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
        return timeA - timeB;
      }
      return String(a.bank_id || '').localeCompare(String(b.bank_id || ''));
    });

    groups.push({
      key,
      subject: entry.subject,
      kelas: entry.kelas,
      type: entry.type,
      jenisUjian: entry.jenisUjian,
      previewText: entry.previewText,
      hasImage: entry.hasImage,
      items: sortedItems,
    });
  }

  groups.sort((a, b) => {
    const subjCmp = a.subject.localeCompare(b.subject, undefined, { sensitivity: 'base' });
    if (subjCmp !== 0) return subjCmp;
    const classCmp = a.kelas.localeCompare(b.kelas, undefined, { numeric: true, sensitivity: 'base' });
    if (classCmp !== 0) return classCmp;
    return b.items.length - a.items.length;
  });

  const totalItems = groups.reduce((sum, g) => sum + g.items.length, 0);
  const totalExtraCount = groups.reduce((sum, g) => sum + (g.items.length - 1), 0);

  return {
    groups,
    totalGroups: groups.length,
    totalItems,
    totalExtraCount,
  };
}

/**
 * Menghasilkan daftar bank_id yang disarankan untuk dihapus dari grup duplikat
 * dengan menyisakan 1 soal per grup ('keep-oldest' atau 'keep-newest').
 */
export function pickDuplicateIdsToDelete<T extends DuplicateCheckableQuestion>(
  groups: DuplicateQuestionGroup<T>[],
  strategy: 'keep-oldest' | 'keep-newest' = 'keep-oldest'
): string[] {
  const ids: string[] = [];
  for (const group of groups) {
    if (group.items.length < 2) continue;
    if (strategy === 'keep-newest') {
      for (let i = 0; i < group.items.length - 1; i++) {
        ids.push(group.items[i].bank_id);
      }
    } else {
      for (let i = 1; i < group.items.length; i++) {
        ids.push(group.items[i].bank_id);
      }
    }
  }
  return ids;
}
