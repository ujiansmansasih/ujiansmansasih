// src/lib/exam-security.ts
// Konstanta anti-cheat bersama & helper forensik integritas ujian.

import { isViolationEvent, parseExamLog } from './exam-log';

export const MAX_EXAM_VIOLATIONS = 3;
export const EXAM_HIDDEN_VIOLATION_GRACE_MS = 2000;
export const EXAM_BLUR_VIOLATION_GRACE_MS = 1800;

export interface RawExamLogEntry {
  log_id?: string | null;
  violation_count?: number | null;
  details?: unknown;
  created_at?: string | null;
}

export interface StudentExamLogSummary {
  activeViolationCount: number;
  totalViolationCount: number;
  resetCount: number;
  lastResetAt: string | null;
}

export type IntegrityRiskLevel = 'normal' | 'warning' | 'high';

export interface IntegrityFlag {
  code:
    | 'STATUS_CURANG'
    | 'TOO_FAST_HIGH_SCORE'
    | 'SUSPICIOUSLY_FAST'
    | 'VIOLATIONS_RECORDED'
    | 'SESSION_RESET_RECORDED';
  label: string;
  detail: string;
  severity: 'warning' | 'high';
}

export interface ExamIntegritySummary {
  elapsedSeconds: number | null;
  elapsedLabel: string;
  activeViolationCount: number;
  totalViolationCount: number;
  resetCount: number;
  riskLevel: IntegrityRiskLevel;
  flags: IntegrityFlag[];
}

function toTimeMs(raw: unknown): number | null {
  if (!raw) return null;
  const ms = new Date(String(raw)).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function isResetLogEntry(row: RawExamLogEntry): boolean {
  const parsed = parseExamLog(row.details);
  if (parsed?.eventType === 'MONITOR_RESET') return true;
  const logId = String(row.log_id || '').trim().toUpperCase();
  return logId.startsWith('LOG-RESET-');
}

export function isViolationLogEntry(row: RawExamLogEntry): boolean {
  const parsed = parseExamLog(row.details);
  if (parsed) {
    return isViolationEvent(parsed);
  }
  const vCount = Number(row.violation_count || 0);
  if (Number.isFinite(vCount) && vCount > 0) return true;
  const legacyText = String(row.details || '').toLowerCase();
  return legacyText.includes('pindah tab') || legacyText.includes('pelanggaran');
}

/**
 * Meringkas log pelanggaran & reset sesi siswa.
 * Pelanggaran aktif hanya dihitung setelah `MONITOR_RESET` terakhir agar
 * siswa yang di-reset pengawas memulai kuota pelanggaran baru, sambil tetap
 * menyimpan total riwayat pelanggaran untuk audit forensik.
 */
export function summarizeStudentExamLogs(rows: RawExamLogEntry[]): StudentExamLogSummary {
  if (!rows || rows.length === 0) {
    return {
      activeViolationCount: 0,
      totalViolationCount: 0,
      resetCount: 0,
      lastResetAt: null,
    };
  }

  let lastResetMs = -1;
  let lastResetAt: string | null = null;
  let resetCount = 0;

  for (const row of rows) {
    if (!isResetLogEntry(row)) continue;
    resetCount += 1;
    const parsed = parseExamLog(row.details);
    const ms = toTimeMs(parsed?.at || row.created_at) ?? 0;
    if (ms >= lastResetMs) {
      lastResetMs = ms;
      lastResetAt = (parsed?.at || row.created_at || null) as string | null;
    }
  }

  let totalViolationCount = 0;
  let activeViolationCount = 0;

  for (const row of rows) {
    if (!isViolationLogEntry(row)) continue;
    totalViolationCount += 1;
    const parsed = parseExamLog(row.details);
    const ms = toTimeMs(parsed?.at || row.created_at) ?? 0;
    if (lastResetMs < 0 || ms > lastResetMs) {
      activeViolationCount += 1;
    }
  }

  return {
    activeViolationCount,
    totalViolationCount,
    resetCount,
    lastResetAt,
  };
}

export function formatElapsedDuration(elapsedSeconds: number | null): string {
  if (elapsedSeconds === null || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
    return '-';
  }
  const total = Math.round(elapsedSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}j ${minutes}m` : `${hours}j`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes}m ${seconds}d` : `${minutes}m`;
  }
  return `${seconds}d`;
}

export function evaluateExamIntegrityAnomaly(params: {
  startTime: unknown;
  submitTime: unknown;
  status: unknown;
  score: unknown;
  durationMinutes?: unknown;
  totalQuestions?: unknown;
  logSummary?: Partial<StudentExamLogSummary>;
}): ExamIntegritySummary {
  const startMs = toTimeMs(params.startTime);
  const submitMs = toTimeMs(params.submitTime);
  const elapsedSeconds =
    startMs !== null && submitMs !== null && submitMs >= startMs
      ? Math.round((submitMs - startMs) / 1000)
      : null;

  const score = Number(params.score ?? 0);
  const durationMinutes = Number(params.durationMinutes ?? 0);
  const totalQuestions = Number(params.totalQuestions ?? 0);
  const statusLower = String(params.status || '').trim().toLowerCase();
  const activeViolationCount = Math.max(0, Number(params.logSummary?.activeViolationCount || 0));
  const totalViolationCount = Math.max(activeViolationCount, Number(params.logSummary?.totalViolationCount || 0));
  const resetCount = Math.max(0, Number(params.logSummary?.resetCount || 0));

  const flags: IntegrityFlag[] = [];

  if (statusLower === 'curang') {
    flags.push({
      code: 'STATUS_CURANG',
      label: 'Terindikasi Curang',
      detail: 'Ujian dihentikan karena pelanggaran atau tindakan pengawas.',
      severity: 'high',
    });
  }

  const isCompleted = statusLower === 'completed' || statusLower === 'selesai';
  if (isCompleted && elapsedSeconds !== null && elapsedSeconds > 0 && totalQuestions >= 10) {
    const secPerQuestion = elapsedSeconds / totalQuestions;
    const fifteenPercentDurationSec = durationMinutes >= 15 ? Math.round(durationMinutes * 60 * 0.15) : Infinity;
    const veryFastThresholdSec = Math.min(fifteenPercentDurationSec, totalQuestions * 6);

    if ((score >= 85 && elapsedSeconds < veryFastThresholdSec) || (score >= 80 && secPerQuestion < 4)) {
      flags.push({
        code: 'TOO_FAST_HIGH_SCORE',
        label: 'Selesai Sangat Cepat + Nilai Tinggi',
        detail: `Selesai dalam ${formatElapsedDuration(elapsedSeconds)} (~${secPerQuestion.toFixed(1)} detik/soal) dengan nilai ${score}.`,
        severity: 'high',
      });
    } else if (durationMinutes >= 15 && score >= 75 && secPerQuestion < 8) {
      flags.push({
        code: 'SUSPICIOUSLY_FAST',
        label: 'Durasi Pengerjaan Cepat',
        detail: `Selesai dalam ${formatElapsedDuration(elapsedSeconds)} (~${secPerQuestion.toFixed(1)} detik/soal) dengan nilai ${score}.`,
        severity: 'warning',
      });
    }
  }

  if (totalViolationCount > 0 && statusLower !== 'curang') {
    const highRisk = activeViolationCount >= MAX_EXAM_VIOLATIONS || totalViolationCount >= MAX_EXAM_VIOLATIONS;
    flags.push({
      code: 'VIOLATIONS_RECORDED',
      label: `${totalViolationCount}x Pelanggaran Tercatat`,
      detail: `Tercatat ${totalViolationCount} pelanggaran fokus/perilaku selama ujian (${activeViolationCount} pada sesi terakhir).`,
      severity: highRisk ? 'high' : 'warning',
    });
  }

  if (resetCount > 0) {
    flags.push({
      code: 'SESSION_RESET_RECORDED',
      label: `Sesi Di-reset (${resetCount}x)`,
      detail: `Sesi ujian siswa pernah di-reset sebanyak ${resetCount} kali.`,
      severity: 'warning',
    });
  }

  let riskLevel: IntegrityRiskLevel = 'normal';
  if (flags.some((f) => f.severity === 'high')) {
    riskLevel = 'high';
  } else if (flags.length > 0) {
    riskLevel = 'warning';
  }

  return {
    elapsedSeconds,
    elapsedLabel: formatElapsedDuration(elapsedSeconds),
    activeViolationCount,
    totalViolationCount,
    resetCount,
    riskLevel,
    flags,
  };
}
