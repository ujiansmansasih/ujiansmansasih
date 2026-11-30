// src/lib/exam-deadline.ts
// Util hard-deadline ujian sisi server.

import { supabaseAdmin } from '@/lib/supabase';
import { calculateScore } from '@/lib/scoring';
import { getCachedScoringQuestions } from '@/lib/exam-schedule-cache';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { Question } from '@/types';

export const SUBMIT_DEADLINE_GRACE_MS = 15_000;

export interface HardDeadlineInfo {
  startMs: number;
  deadlineMs: number;
  remainingSeconds: number;
  expired: boolean;
}

function parseTimeMs(raw: unknown): number | null {
  if (!raw) return null;
  const ms = new Date(String(raw)).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function parseAnswersJson(raw: unknown): Record<string, unknown> {
  try {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    }
  } catch {
    // fallback {}
  }
  return {};
}

export function computeHardDeadline(
  startTime: unknown,
  durationMinutes: unknown,
  examEndTime: unknown,
  nowMs: number = Date.now()
): HardDeadlineInfo {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const startMs = parseTimeMs(startTime) ?? safeNow;

  const durationNum = Number(durationMinutes);
  const safeDurationMinutes = Number.isFinite(durationNum) && durationNum > 0 ? durationNum : 0;
  const durationDeadlineMs = startMs + Math.round(safeDurationMinutes * 60 * 1000);

  const examEndMs = parseTimeMs(examEndTime);
  const deadlineMs = examEndMs !== null ? Math.min(durationDeadlineMs, examEndMs) : durationDeadlineMs;

  const remainingMs = deadlineMs - safeNow;
  const remainingSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const expired = safeNow >= deadlineMs;

  return {
    startMs,
    deadlineMs,
    remainingSeconds,
    expired,
  };
}

export async function finalizeResponseWithScoring(params: {
  responseId: string;
  examID: string;
  answers: Record<string, unknown>;
  status?: string;
  questions?: Question[];
}) {
  const { responseId, examID, answers, status = 'Completed', questions: preloadedQuestions } = params;

  let questions = preloadedQuestions;
  if (!questions) {
    const data = await getCachedScoringQuestions(examID);
    if (!data) {
      throw new Error('Gagal memuat soal untuk penilaian deadline.');
    }
    questions = data as unknown as Question[];
  }

  const { score } = calculateScore(questions, answers);

  let updateQuery = supabaseAdmin
    .from('responses')
    .update({
      answers_json: answers,
      score,
      submit_time: new Date().toISOString(),
      status,
    })
    .eq('response_id', responseId);

  // Jangan pernah menimpa status Curang (diskualifikasi admin) kembali menjadi Completed
  if (String(status).trim().toLowerCase() !== 'curang') {
    updateQuery = updateQuery.neq('status', 'Curang');
  }

  const { error: upErr } = await updateQuery;

  if (upErr) {
    throw new Error('Gagal finalisasi response pada deadline.');
  }

  invalidateMonitorCache(String(examID));

  return { score };
}
