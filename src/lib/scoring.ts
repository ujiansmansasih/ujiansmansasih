// src/lib/scoring.ts
// Engine penilaian ujian dan normalisasi jawaban lintas tipe soal

import type { Question } from '@/types';

const OPTION_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const OPTION_PREFIX_PATTERNS: RegExp[] = [
  /^\s*(?:\([A-Za-z]\)|[A-Za-z][.):])(?:\s|&nbsp;|\u00A0)*/i,
];

export interface NormalizedOption {
  index: number;
  key: string;
  rawText: string;
  comparable: string;
  comparableWithoutPrefix: string;
}

export interface QuestionEvaluation {
  earnedPoints: number;
  maxPoints: number;
  ratio: number;
  isFullCorrect: boolean;
  isEvaluated: boolean;
  selectedOptionIndices: number[];
  correctOptionIndices: number[];
}

export function normalizeComparableContent(raw: unknown): string {
  const withImageTokens = String(raw ?? '').replace(
    /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi,
    (_m, src) => ` [img:${String(src).trim()}] `
  );

  return withImageTokens
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripOptionPrefix(text: string): string {
  let cleaned = text;
  for (const pattern of OPTION_PREFIX_PATTERNS) {
    const next = cleaned.replace(pattern, '');
    if (next !== cleaned) {
      cleaned = next;
      break;
    }
  }
  return cleaned.trim();
}

export function stripOptionDisplayText(raw: unknown): string {
  const str = String(raw ?? '');
  const textOnly = str
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (textOnly) return textOnly;
  if (/<img\b/i.test(str)) return '[Gambar Opsi]';
  return '';
}

export function parseQuestionOptions(raw: unknown): NormalizedOption[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }

  return arr.map((opt, index) => {
    const defaultKey = OPTION_LETTERS[index] || String(index + 1);
    let key = defaultKey;
    let rawText = '';

    if (typeof opt === 'string') {
      rawText = opt;
    } else if (opt && typeof opt === 'object') {
      const obj = opt as Record<string, unknown>;
      key = String(obj.key || obj.label || defaultKey).trim() || defaultKey;
      rawText = String(obj.text ?? obj.content ?? obj.value ?? key);
    } else {
      rawText = String(opt ?? '');
    }

    const comparable = normalizeComparableContent(rawText);
    const comparableWithoutPrefix = stripOptionPrefix(comparable);

    return {
      index,
      key,
      rawText,
      comparable,
      comparableWithoutPrefix,
    };
  });
}

function findOptionIndexByLetter(options: NormalizedOption[], token: string): number {
  const clean = token.trim().toUpperCase();
  if (!clean) return -1;

  const byCustomKey = options.findIndex((o) => o.key.toUpperCase() === clean);
  if (byCustomKey !== -1) return byCustomKey;

  if (clean.length === 1) {
    const letterIdx = OPTION_LETTERS.indexOf(clean);
    if (letterIdx !== -1 && letterIdx < options.length) {
      return letterIdx;
    }
  }

  return -1;
}

function findOptionIndexByContent(options: NormalizedOption[], token: string): number {
  const norm = normalizeComparableContent(token);
  if (!norm) return -1;

  const exactIdx = options.findIndex((o) => o.comparable !== '' && o.comparable === norm);
  if (exactIdx !== -1) return exactIdx;

  const normNoPrefix = stripOptionPrefix(norm);
  if (!normNoPrefix) return -1;

  return options.findIndex(
    (o) =>
      o.comparableWithoutPrefix !== '' &&
      (o.comparableWithoutPrefix === normNoPrefix || o.comparable === normNoPrefix)
  );
}

/**
 * Untuk kunci jawaban guru/importer: huruf tunggal ('A'..'E') diprioritaskan
 * sebagai penunjuk indeks opsi terlebih dahulu, baru dicocokkan ke teks opsi.
 */
export function resolveCorrectOptionIndices(
  options: NormalizedOption[],
  correctRaw: unknown
): number[] {
  const rawStr = String(correctRaw ?? '').trim();
  if (!rawStr || options.length === 0) return [];

  const byLetter = findOptionIndexByLetter(options, rawStr);
  if (byLetter !== -1) return [byLetter];

  const byContent = findOptionIndexByContent(options, rawStr);
  if (byContent !== -1) return [byContent];

  return [];
}

function parseTokenList(raw: unknown, options: NormalizedOption[]): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v ?? '').trim()).filter(Boolean);
  }
  const str = String(raw ?? '').trim();
  if (!str) return [];

  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) {
      return parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
    }
  } catch {
    // Fallback ke pemisahan koma/titik koma jika bukan JSON array
  }

  if (options.length > 0 && findOptionIndexByContent(options, str) !== -1) {
    return [str];
  }

  return str
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function resolveMultiCorrectOptionIndices(
  options: NormalizedOption[],
  correctRaw: unknown
): number[] {
  const tokens = parseTokenList(correctRaw, options);
  const resolved = new Set<number>();

  for (const token of tokens) {
    const byLetter = findOptionIndexByLetter(options, token);
    if (byLetter !== -1) {
      resolved.add(byLetter);
      continue;
    }
    const byContent = findOptionIndexByContent(options, token);
    if (byContent !== -1) {
      resolved.add(byContent);
    }
  }

  return Array.from(resolved).sort((a, b) => a - b);
}

/**
 * Untuk jawaban siswa: UI menyimpan string teks opsi penuh, sehingga pencocokan
 * konten diprioritaskan sebelum fallback huruf opsi (menghindari bias saat opsi berisi "A", "B", dst.).
 */
export function resolveStudentOptionIndices(
  options: NormalizedOption[],
  studentRaw: unknown,
  isMulti: boolean = false
): number[] {
  if (studentRaw === undefined || studentRaw === null || studentRaw === '') return [];
  if (options.length === 0) return [];

  const tokens = isMulti
    ? parseTokenList(studentRaw, options)
    : [String(studentRaw).trim()].filter(Boolean);

  const resolved = new Set<number>();
  for (const token of tokens) {
    const byContent = findOptionIndexByContent(options, token);
    if (byContent !== -1) {
      resolved.add(byContent);
      continue;
    }
    const byLetter = findOptionIndexByLetter(options, token);
    if (byLetter !== -1) {
      resolved.add(byLetter);
    }
  }

  return Array.from(resolved).sort((a, b) => a - b);
}

export function normalizeBSValue(raw: unknown): 'benar' | 'salah' | '' {
  const text = normalizeComparableContent(raw);
  if (!text) return '';
  if (text === 'salah' || text === 'tidak sesuai' || (text.includes('tidak') && text.includes('sesuai'))) {
    return 'salah';
  }
  if (text === 'benar' || text === 'sesuai') {
    return 'benar';
  }
  if (text.includes('salah')) return 'salah';
  if (text.includes('benar')) return 'benar';
  return '';
}

function parsePlainObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function parseJodohPairs(raw: unknown): Array<{ q: string; a: string }> {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }

  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      q: String(item.q ?? ''),
      a: String(item.a ?? ''),
    }))
    .filter((pair) => pair.q !== '' || pair.a !== '');
}

export function normalizeQuestionType(rawType: unknown): 'PG' | 'PG_KOMPLEKS' | 'BS' | 'JODOH' | 'ESAI' | 'ISIAN' {
  const upper = String(rawType || '').trim().toUpperCase();
  if (upper === 'PG_KOMPLEKS') return 'PG_KOMPLEKS';
  if (upper === 'BS' || upper === 'BENAR_SALAH') return 'BS';
  if (upper === 'JODOH' || upper === 'MENJODOHKAN') return 'JODOH';
  if (upper === 'ESAI' || upper === 'ESSAY') return 'ESAI';
  if (upper === 'ISIAN') return 'ISIAN';
  return 'PG';
}

export const DEFAULT_ESSAY_MAX_POINT = 10;

export function getEffectiveEssayMaxPoint(rawPoint: unknown): number {
  const num = Number(rawPoint);
  return Number.isFinite(num) && num > 0 ? num : DEFAULT_ESSAY_MAX_POINT;
}

export function evaluateQuestionScore(
  q: Question,
  userAns: unknown,
  allAnswers?: Record<string, unknown>
): QuestionEvaluation {
  const qType = normalizeQuestionType(q.type);
  const weight = Number(q.point) > 0 ? Number(q.point) : 10;

  if (qType === 'ESAI') {
    const manualRaw = allAnswers?.[`__essay_score__${q.question_id}`];
    const manualScore = manualRaw !== undefined && manualRaw !== null && manualRaw !== ''
      ? Number(manualRaw)
      : NaN;

    if (Number.isFinite(manualScore) && manualScore >= 0) {
      const essayMax = getEffectiveEssayMaxPoint(q.point);
      const earned = Math.min(essayMax, Math.max(0, manualScore));
      const ratio = earned / essayMax;
      return {
        earnedPoints: earned,
        maxPoints: essayMax,
        ratio,
        isFullCorrect: ratio >= 1 - 1e-9,
        isEvaluated: true,
        selectedOptionIndices: [],
        correctOptionIndices: [],
      };
    }

    const keyNorm = normalizeComparableContent(q.correct_answer);
    if (keyNorm) {
      const ansNorm = normalizeComparableContent(userAns);
      const match = ansNorm !== '' && ansNorm === keyNorm;
      return {
        earnedPoints: match ? weight : 0,
        maxPoints: weight,
        ratio: match ? 1 : 0,
        isFullCorrect: match,
        isEvaluated: true,
        selectedOptionIndices: [],
        correctOptionIndices: [],
      };
    }

    return {
      earnedPoints: 0,
      maxPoints: 0,
      ratio: 0,
      isFullCorrect: false,
      isEvaluated: false,
      selectedOptionIndices: [],
      correctOptionIndices: [],
    };
  }

  if (qType === 'PG') {
    const options = parseQuestionOptions(q.options);
    const correctIndices = resolveCorrectOptionIndices(options, q.correct_answer);
    const selectedIndices = resolveStudentOptionIndices(options, userAns, false);

    let isCorrect = false;
    if (options.length > 0 && correctIndices.length > 0) {
      const expectedIdx = correctIndices[0];
      const expectedText = options[expectedIdx]?.comparable || '';
      if (selectedIndices.length > 0) {
        const chosenIdx = selectedIndices[0];
        const chosenText = options[chosenIdx]?.comparable || '';
        isCorrect = chosenIdx === expectedIdx || (expectedText !== '' && chosenText === expectedText);
      } else if (userAns !== undefined && userAns !== null && String(userAns).trim() !== '') {
        const userNorm = normalizeComparableContent(userAns);
        isCorrect = expectedText !== '' && userNorm === expectedText;
      }
    } else {
      const userNorm = normalizeComparableContent(userAns);
      const keyNorm = normalizeComparableContent(q.correct_answer);
      isCorrect = keyNorm !== '' && userNorm === keyNorm;
    }

    return {
      earnedPoints: isCorrect ? weight : 0,
      maxPoints: weight,
      ratio: isCorrect ? 1 : 0,
      isFullCorrect: isCorrect,
      isEvaluated: true,
      selectedOptionIndices: selectedIndices,
      correctOptionIndices: correctIndices,
    };
  }

  if (qType === 'PG_KOMPLEKS') {
    const options = parseQuestionOptions(q.options);
    const correctIndices = resolveMultiCorrectOptionIndices(options, q.correct_answer);
    const selectedIndices = resolveStudentOptionIndices(options, userAns, true);

    let ratio = 0;

    if (options.length > 0 && correctIndices.length > 0) {
      const rawUserTokens = parseTokenList(userAns, options);
      const resolvedTokensCount = selectedIndices.length;
      const unresolvedCount = rawUserTokens.filter((token) => {
        return findOptionIndexByContent(options, token) === -1 && findOptionIndexByLetter(options, token) === -1;
      }).length;

      const correctSet = new Set(correctIndices);
      let matchCount = 0;
      let wrongCount = unresolvedCount;
      for (const idx of selectedIndices) {
        if (correctSet.has(idx)) matchCount += 1;
        else wrongCount += 1;
      }

      if (wrongCount === 0 && matchCount > 0 && resolvedTokensCount > 0) {
        ratio = matchCount / correctIndices.length;
      }
    } else {
      const keySet = new Set(
        parseTokenList(q.correct_answer, options)
          .map((t) => normalizeComparableContent(t))
          .filter(Boolean)
      );
      const userSet = new Set(
        parseTokenList(userAns, options)
          .map((t) => normalizeComparableContent(t))
          .filter(Boolean)
      );

      let matchCount = 0;
      let wrongCount = 0;
      for (const val of userSet) {
        if (keySet.has(val)) matchCount += 1;
        else wrongCount += 1;
      }

      if (wrongCount === 0 && matchCount > 0 && keySet.size > 0) {
        ratio = matchCount / keySet.size;
      }
    }

    const earned = ratio * weight;
    return {
      earnedPoints: earned,
      maxPoints: weight,
      ratio,
      isFullCorrect: ratio >= 1 - 1e-9,
      isEvaluated: true,
      selectedOptionIndices: selectedIndices,
      correctOptionIndices: correctIndices,
    };
  }

  if (qType === 'BS') {
    const keyObj = parsePlainObject(q.correct_answer);
    if (!keyObj) {
      const userBs = normalizeBSValue(userAns) || normalizeComparableContent(userAns);
      const keyBs = normalizeBSValue(q.correct_answer) || normalizeComparableContent(q.correct_answer);
      const match = keyBs !== '' && userBs === keyBs;
      return {
        earnedPoints: match ? weight : 0,
        maxPoints: weight,
        ratio: match ? 1 : 0,
        isFullCorrect: match,
        isEvaluated: true,
        selectedOptionIndices: [],
        correctOptionIndices: [],
      };
    }

    const ansObj = parsePlainObject(userAns) || {};
    const keyEntries = Object.entries(keyObj);
    const totalRows = keyEntries.length;
    let ratio = 0;

    if (totalRows > 0) {
      let matches = 0;
      for (const [idx, rawExpected] of keyEntries) {
        const expected = normalizeBSValue(rawExpected) || normalizeComparableContent(rawExpected);
        const actual = normalizeBSValue(ansObj[idx]) || normalizeComparableContent(ansObj[idx]);
        if (expected !== '' && actual === expected) {
          matches += 1;
        }
      }
      ratio = matches / totalRows;
    }

    return {
      earnedPoints: ratio * weight,
      maxPoints: weight,
      ratio,
      isFullCorrect: totalRows > 0 && ratio >= 1 - 1e-9,
      isEvaluated: true,
      selectedOptionIndices: [],
      correctOptionIndices: [],
    };
  }

  if (qType === 'JODOH') {
    const correctPairs = parseJodohPairs(q.options);
    const userObj = parsePlainObject(userAns);
    let ratio = 0;

    if (correctPairs.length > 0 && userObj) {
      const normalizedUserByKey = new Map<string, string>();
      for (const [k, v] of Object.entries(userObj)) {
        const normK = normalizeComparableContent(k);
        if (normK) normalizedUserByKey.set(normK, String(v ?? ''));
      }

      let matches = 0;
      for (const pair of correctPairs) {
        const rawChosen =
          userObj[pair.q] !== undefined
            ? String(userObj[pair.q] ?? '')
            : (normalizedUserByKey.get(normalizeComparableContent(pair.q)) ?? '');

        if (rawChosen === pair.a) {
          matches += 1;
          continue;
        }
        const normChosen = normalizeComparableContent(rawChosen);
        const normExpected = normalizeComparableContent(pair.a);
        if (normExpected !== '' && normChosen === normExpected) {
          matches += 1;
        }
      }
      ratio = matches / correctPairs.length;
    }

    return {
      earnedPoints: ratio * weight,
      maxPoints: weight,
      ratio,
      isFullCorrect: correctPairs.length > 0 && ratio >= 1 - 1e-9,
      isEvaluated: true,
      selectedOptionIndices: [],
      correctOptionIndices: [],
    };
  }

  // ISIAN
  const userNorm = normalizeComparableContent(userAns);
  const keyNorm = normalizeComparableContent(q.correct_answer);
  const isCorrect = keyNorm !== '' && userNorm === keyNorm;
  return {
    earnedPoints: isCorrect ? weight : 0,
    maxPoints: weight,
    ratio: isCorrect ? 1 : 0,
    isFullCorrect: isCorrect,
    isEvaluated: true,
    selectedOptionIndices: [],
    correctOptionIndices: [],
  };
}

export function calculateScore(
  questions: Question[],
  answers: Record<string, unknown>
): { score: number; maxPoints: number; totalPoints: number } {
  let totalPoints = 0;
  let maxPoints = 0;

  for (const q of questions) {
    // Soal esai tanpa bobot nilai otomatis karena dinilai manual oleh guru
    if (normalizeQuestionType(q.type) === 'ESAI') continue;

    const result = evaluateQuestionScore(q, answers[q.question_id], answers);
    maxPoints += result.maxPoints;
    totalPoints += result.earnedPoints;
  }

  const score = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100) : 0;
  return { score, maxPoints, totalPoints };
}

/**
 * Menghitung skor gabungan soal non-Esai otomatis + soal Esai yang dinilai manual guru.
 * Jika belum ada satu pun soal Esai yang memiliki nilai manual (`__essay_score__`),
 * pembagi hanya memakai total poin non-Esai agar nilai akhir tidak terpotong.
 */
export function calculateScoreWithManualEssays(
  questions: Question[],
  answers: Record<string, unknown>
): {
  score: number;
  nonEsaiMax: number;
  autoRawPoints: number;
  esaiManualPoin: number;
  esaiMaxPoin: number;
  hasScoredEssay: boolean;
} {
  const { maxPoints: nonEsaiMax, totalPoints: autoRawPoints } = calculateScore(questions, answers);

  let esaiManualPoin = 0;
  let esaiMaxPoin = 0;
  let hasScoredEssay = false;

  for (const q of questions) {
    if (normalizeQuestionType(q.type) !== 'ESAI') continue;
    const essayPoint = getEffectiveEssayMaxPoint(q.point);
    esaiMaxPoin += essayPoint;
    const manualRaw = answers[`__essay_score__${q.question_id}`];
    if (manualRaw !== undefined && manualRaw !== null && String(manualRaw).trim() !== '') {
      const parsedVal = parseFloat(String(manualRaw));
      if (Number.isFinite(parsedVal) && parsedVal >= 0) {
        hasScoredEssay = true;
        esaiManualPoin += Math.min(essayPoint, parsedVal);
      }
    }
  }

  const totalMaxPoints = nonEsaiMax + (hasScoredEssay ? esaiMaxPoin : 0);
  const score =
    totalMaxPoints > 0
      ? Math.min(
          100,
          Math.round(((autoRawPoints + (hasScoredEssay ? esaiManualPoin : 0)) / totalMaxPoints) * 100)
        )
      : 0;

  return {
    score,
    nonEsaiMax,
    autoRawPoints,
    esaiManualPoin,
    esaiMaxPoin: hasScoredEssay ? esaiMaxPoin : 0,
    hasScoredEssay,
  };
}

// ── Helper: konversi nilai ke predikat KKM ─────────────────
export interface Predikat {
  label: string;
  keterangan: string;
  color: string;
  bg: string;
  border: string;
}

export function getPredikat(score: number): Predikat {
  if (score <= 50) return {
    label: 'Nilai Kurang',
    keterangan: 'di bawah KKM',
    color: '#dc2626',
    bg: '#fef2f2',
    border: '#fecaca',
  };
  if (score <= 75) return {
    label: 'Nilai Cukup',
    keterangan: 'sesuai KKM',
    color: '#d97706',
    bg: '#fffbeb',
    border: '#fde68a',
  };
  if (score <= 85) return {
    label: 'Nilai Baik',
    keterangan: 'di atas KKM',
    color: '#297bbf',
    bg: '#eff6ff',
    border: '#bfdbfe',
  };
  return {
    label: 'Nilai Sangat Baik',
    keterangan: 'di atas KKM',
    color: '#16a34a',
    bg: '#f0fdf4',
    border: '#bbf7d0',
  };
}
