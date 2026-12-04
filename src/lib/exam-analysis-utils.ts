// src/lib/exam-analysis-utils.ts
// Utilitas murni (client & server safe) untuk analisis nilai ujian, normalisasi/katrol skor, dan helper log

import { isViolationEvent, parseExamLog } from './exam-log';

export type AnalisisTab = 'pelanggaran' | 'durasi' | 'nilai';

export type ScoreMode = 'raw' | 'proportional' | 'linear';

export interface ViolationAnalysisItem {
  userId: string;
  nama: string;
  kelas: string;
  totalPelanggaran: number;
  jumlahKejadian: number;
  jumlahUjianMelanggar: number;
  tabSwitchCount: number;
  otherViolationCount: number;
}

export interface DurationAnalysisItem {
  userId: string;
  nama: string;
  kelas: string;
  jumlahUjian: number;
  avgDurationMinutes: number | null;
  minDurationMinutes: number | null;
  maxDurationMinutes: number | null;
  avgDurationPct: number | null;
}

export interface ScoreSummaryMetrics {
  jumlahUjian: number;
  avgScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  predikat: string;
}

export interface ScoreAnalysisItem extends ScoreSummaryMetrics {
  userId: string;
  nama: string;
  kelas: string;
  curangCount: number;
  completedOnly: ScoreSummaryMetrics;
}

export interface ExamAnalysisResult {
  activeJenisUjian: string;
  selectedJenisUjian: string;
  selectedSubject: string;
  classes: string[];
  subjects: string[];
  jenisUjianList: string[];
  pelanggaran: ViolationAnalysisItem[];
  durasi: DurationAnalysisItem[];
  nilai: ScoreAnalysisItem[];
}

export interface ScoreBounds {
  actualMin: number | null;
  actualMax: number | null;
}

export interface ScoreScaleOptions {
  mode: ScoreMode;
  targetMin: number;
  targetMax: number;
}

export interface DisplayScoreAnalysisItem extends ScoreAnalysisItem {
  rawAvgScore: number | null;
  rawMinScore: number | null;
  rawMaxScore: number | null;
  rawPredikat: string;
}

export function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function getScorePredikat(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return '-';
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 75) return 'C';
  return 'D';
}

export function sanitizeScaleOptions(options: Partial<ScoreScaleOptions>): ScoreScaleOptions {
  const mode: ScoreMode =
    options.mode === 'proportional' || options.mode === 'linear' ? options.mode : 'raw';
  const rawMax = Number(options.targetMax);
  const targetMax = Number.isFinite(rawMax) ? Math.max(1, Math.min(100, rawMax)) : 100;
  const rawMin = Number(options.targetMin);
  const targetMin = Number.isFinite(rawMin) ? Math.max(0, Math.min(targetMax, rawMin)) : 0;
  return { mode, targetMin, targetMax };
}

export function resolveStudentScoreMetrics(
  item: ScoreAnalysisItem,
  includeCurang: boolean
): ScoreSummaryMetrics {
  if (!includeCurang && item.completedOnly) {
    return item.completedOnly;
  }
  return {
    jumlahUjian: item.jumlahUjian,
    avgScore: item.avgScore,
    minScore: item.minScore,
    maxScore: item.maxScore,
    predikat: item.predikat,
  };
}

export function computeCohortScoreBounds(
  items: Array<Pick<ScoreSummaryMetrics, 'minScore' | 'maxScore'>>
): ScoreBounds {
  let actualMin: number | null = null;
  let actualMax: number | null = null;

  for (const item of items) {
    if (item.minScore !== null && Number.isFinite(item.minScore)) {
      actualMin = actualMin === null ? item.minScore : Math.min(actualMin, item.minScore);
    }
    if (item.maxScore !== null && Number.isFinite(item.maxScore)) {
      actualMax = actualMax === null ? item.maxScore : Math.max(actualMax, item.maxScore);
    }
  }

  return { actualMin, actualMax };
}

export function scaleScoreValue(
  value: number | null,
  bounds: ScoreBounds,
  options: ScoreScaleOptions
): number | null {
  if (value === null || !Number.isFinite(value)) return null;

  const safe = sanitizeScaleOptions(options);
  if (safe.mode === 'raw') {
    return roundTo(value, 2);
  }

  if (safe.mode === 'proportional') {
    if (bounds.actualMax === null || !Number.isFinite(bounds.actualMax) || bounds.actualMax <= 0) {
      return roundTo(Math.max(0, Math.min(100, value)), 2);
    }
    const scaled = (value / bounds.actualMax) * safe.targetMax;
    return roundTo(Math.max(0, Math.min(100, scaled)), 2);
  }

  // Linear Min-Max: [actualMin..actualMax] -> [targetMin..targetMax]
  if (
    bounds.actualMin === null ||
    bounds.actualMax === null ||
    !Number.isFinite(bounds.actualMin) ||
    !Number.isFinite(bounds.actualMax) ||
    bounds.actualMax <= bounds.actualMin
  ) {
    return roundTo(Math.max(0, Math.min(100, value)), 2);
  }

  const ratio = (value - bounds.actualMin) / (bounds.actualMax - bounds.actualMin);
  const scaled = safe.targetMin + ratio * (safe.targetMax - safe.targetMin);
  return roundTo(Math.max(0, Math.min(100, scaled)), 2);
}

export function buildDisplayScoreItems(
  items: ScoreAnalysisItem[],
  options: {
    filterClass?: string;
    includeCurang: boolean;
    scale: ScoreScaleOptions;
  }
): {
  bounds: ScoreBounds;
  items: DisplayScoreAnalysisItem[];
} {
  const cohortFiltered = items.filter((item) => {
    if (options.filterClass && item.kelas !== options.filterClass) return false;
    return true;
  });

  const resolvedList = cohortFiltered.map((item) => ({
    item,
    metrics: resolveStudentScoreMetrics(item, options.includeCurang),
  }));

  const bounds = computeCohortScoreBounds(resolvedList.map((entry) => entry.metrics));
  const safeScale = sanitizeScaleOptions(options.scale);

  const displayItems: DisplayScoreAnalysisItem[] = resolvedList.map(({ item, metrics }) => {
    const scaledAvg = scaleScoreValue(metrics.avgScore, bounds, safeScale);
    const scaledMin = scaleScoreValue(metrics.minScore, bounds, safeScale);
    const scaledMax = scaleScoreValue(metrics.maxScore, bounds, safeScale);

    return {
      ...item,
      jumlahUjian: metrics.jumlahUjian,
      rawAvgScore: metrics.avgScore,
      rawMinScore: metrics.minScore,
      rawMaxScore: metrics.maxScore,
      rawPredikat: metrics.predikat,
      avgScore: scaledAvg,
      minScore: scaledMin,
      maxScore: scaledMax,
      predikat: getScorePredikat(scaledAvg),
    };
  });

  return { bounds, items: displayItems };
}

function isLegacyViolationDetails(details: string | null | undefined): boolean {
  const lower = String(details || '').toLowerCase();
  return (
    lower.includes('pelanggaran') ||
    lower.includes('pindah tab') ||
    lower.includes('curang') ||
    lower.includes('context menu') ||
    lower.includes('fullscreen')
  );
}

/**
 * Menentukan apakah sebuah baris log termasuk catatan pelanggaran ujian aktif
 * (baik format terstruktur EXAM_LOG maupun format legacy).
 */
export function isExamViolationLogRow(row: {
  violation_count?: number | null;
  details?: string | null;
}): boolean {
  const raw = Number(row.violation_count);
  if (!Number.isFinite(raw) || raw <= 0) return false;
  const parsed = parseExamLog(row.details);
  return parsed ? isViolationEvent(parsed) : isLegacyViolationDetails(row.details);
}
