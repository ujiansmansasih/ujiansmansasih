// src/app/api/responses/violation/route.ts
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { encodeExamLog } from '@/lib/exam-log';
import { checkRateLimit, userExamRateLimitKey } from '@/lib/rate-limit';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import {
  isViolationLogEntry,
  MAX_EXAM_VIOLATIONS,
  RawExamLogEntry,
  summarizeStudentExamLogs,
} from '@/lib/exam-security';
import { computeHardDeadline, parseAnswersJson, SUBMIT_DEADLINE_GRACE_MS } from '@/lib/exam-deadline';
import { getCachedExamRuntimeConfig, getCachedScoringQuestions } from '@/lib/exam-schedule-cache';
import { calculateScore } from '@/lib/scoring';
import { removeUserPresence } from '@/lib/presence';
import { Question } from '@/types';

const VIOLATION_RATE_LIMIT_MS = 8000;

function normalizeViolationEventType(input: unknown): 'VIOLATION_TAB_SWITCH' | 'VIOLATION_OTHER' {
  const raw = String(input || '').trim().toUpperCase();
  if (raw === 'VIOLATION_TAB_SWITCH') return 'VIOLATION_TAB_SWITCH';
  return 'VIOLATION_OTHER';
}

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, token, count, details, eventType, answers } = await request.json();
    if (!userID || !examID || !token) {
      return NextResponse.json({ forceSubmit: true, logged: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const rate = checkRateLimit(userExamRateLimitKey(userID, examID), {
      prefix: 'exam-violation',
      windowMs: 60000,
      max: 12,
    });
    if (!rate.allowed) {
      return NextResponse.json({ forceSubmit: true, logged: false });
    }

    const normalizedEventType = normalizeViolationEventType(eventType);

    const [session, existingRes, logsRes] = await Promise.all([
      verifySessionUser(String(userID), String(token), {
        requireActive: true,
        requiredRole: 'Siswa',
      }),
      supabaseAdmin
        .from('responses')
        .select('response_id, status, start_time, answers_json, score')
        .eq('user_id', userID)
        .eq('exam_id', examID)
        .maybeSingle(),
      supabaseAdmin
        .from('logs')
        .select('log_id, created_at, details, violation_count')
        .eq('user_id', userID)
        .eq('exam_id', examID)
        .not('log_id', 'like', 'LOG-AUDIT-DIST-%')
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    if (!session) {
      return NextResponse.json({ forceSubmit: true, logged: false, message: 'Sesi tidak valid.' }, { status: 403 });
    }

    const existing = existingRes.data;
    const existingStatus = String(existing?.status || '').trim().toLowerCase();
    if (existingStatus === 'completed') {
      return NextResponse.json({ forceSubmit: false, blocked: false, logged: false, alreadyCompleted: true });
    }
    if (existingStatus === 'curang') {
      return NextResponse.json({
        forceSubmit: true,
        blocked: true,
        logged: false,
        serverViolationCount: MAX_EXAM_VIOLATIONS,
        maxViolations: MAX_EXAM_VIOLATIONS,
        score: Number(existing?.score || 0),
      });
    }

    const allLogs = ((logsRes.data || []) as RawExamLogEntry[]).slice();

    // Rate-limit log pelanggaran agar tidak spam/double-count jika event berulang cepat (misal blur + visibility).
    const nowMs = Date.now();
    let shouldLog = true;
    for (const row of allLogs) {
      if (!isViolationLogEntry(row)) continue;
      const createdMs = new Date(String(row.created_at || '')).getTime();
      if (!Number.isNaN(createdMs) && (nowMs - createdMs) < VIOLATION_RATE_LIMIT_MS) {
        shouldLog = false;
        break;
      }
    }

    if (shouldLog) {
      const totalCount = Number.isFinite(Number(count)) ? Number(count) : 0;
      const nowIso = new Date().toISOString();
      const logPayload = encodeExamLog({
        eventType: normalizedEventType,
        source: 'exam-client',
        message: typeof details === 'string' && details.trim()
          ? details.trim()
          : (normalizedEventType === 'VIOLATION_TAB_SWITCH'
            ? 'Pelanggaran fokus ujian: berpindah tab.'
            : 'Pelanggaran perilaku ujian terdeteksi.'),
        meta: {
          totalCount,
        },
        at: nowIso,
      });
      const newLogId = `LOG-VIO-${Date.now()}-${randomUUID().slice(0, 8)}`;
      await supabaseAdmin.from('logs').insert({
        log_id: newLogId,
        user_id: userID,
        exam_id: examID,
        violation_count: 1,
        details: logPayload,
      });
      allLogs.unshift({
        log_id: newLogId,
        violation_count: 1,
        details: logPayload,
        created_at: nowIso,
      });
      invalidateMonitorCache(String(examID));
    }

    const logSummary = summarizeStudentExamLogs(allLogs);
    const serverViolationCount = logSummary.activeViolationCount;

    // Enforcement sisi server: jika pelanggaran aktif mencapai batas, hentikan ujian & blokir akses
    // langsung dari server tanpa bergantung pada submit klien.
    if (serverViolationCount >= MAX_EXAM_VIOLATIONS && existing) {
      const [exam, questions] = await Promise.all([
        getCachedExamRuntimeConfig(String(examID)),
        getCachedScoringQuestions(String(examID)),
      ]);

      let finalAnswers = parseAnswersJson(existing.answers_json);
      if (answers && typeof answers === 'object' && !Array.isArray(answers) && Object.keys(answers as Record<string, unknown>).length > 0) {
        const deadline = exam
          ? computeHardDeadline(existing.start_time, exam.duration, exam.end_date, Date.now() - SUBMIT_DEADLINE_GRACE_MS)
          : { expired: false };
        if (!deadline.expired) {
          finalAnswers = parseAnswersJson(answers);
        }
      }

      const finalScore = questions
        ? calculateScore(questions as unknown as Question[], finalAnswers).score
        : Number(existing.score || 0);

      const { error: updErr } = await supabaseAdmin
        .from('responses')
        .update({
          answers_json: finalAnswers,
          score: finalScore,
          submit_time: new Date().toISOString(),
          status: 'Curang',
        })
        .eq('response_id', existing.response_id)
        .neq('status', 'Completed');

      if (!updErr) {
        await Promise.allSettled([
          supabaseAdmin.from('users').update({ session_token: '' }).eq('user_id', userID),
          removeUserPresence(String(userID)),
          supabaseAdmin.from('logs').insert({
            log_id: `LOG-FORCE-${Date.now()}-${randomUUID().slice(0, 8)}`,
            user_id: userID,
            exam_id: examID,
            violation_count: 0,
            details: encodeExamLog({
              eventType: 'MONITOR_FORCE_SUBMIT',
              source: 'server-auto-disqualify',
              message: `Ujian dihentikan otomatis oleh server karena mencapai batas pelanggaran (${serverViolationCount}/${MAX_EXAM_VIOLATIONS}). Nilai auto-score: ${finalScore}.`,
              meta: {
                serverViolationCount,
                maxViolations: MAX_EXAM_VIOLATIONS,
                score: finalScore,
                responseId: existing.response_id,
              },
            }),
          }),
        ]);
        invalidateMonitorCache(String(examID));
      }

      return NextResponse.json({
        forceSubmit: true,
        blocked: true,
        logged: shouldLog,
        serverViolationCount,
        maxViolations: MAX_EXAM_VIOLATIONS,
        score: finalScore,
      });
    }

    return NextResponse.json({
      forceSubmit: true,
      blocked: false,
      logged: shouldLog,
      serverViolationCount,
      maxViolations: MAX_EXAM_VIOLATIONS,
    });
  } catch {
    return NextResponse.json({ forceSubmit: true, blocked: false, logged: false });
  }
}
