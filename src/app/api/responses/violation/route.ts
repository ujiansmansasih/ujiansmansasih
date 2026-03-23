// src/app/api/responses/violation/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { encodeExamLog, isViolationEvent, parseExamLog } from '@/lib/exam-log';

const VIOLATION_RATE_LIMIT_MS = 8000;

function normalizeViolationEventType(input: unknown): 'VIOLATION_TAB_SWITCH' | 'VIOLATION_OTHER' {
  const raw = String(input || '').trim().toUpperCase();
  if (raw === 'VIOLATION_TAB_SWITCH') return 'VIOLATION_TAB_SWITCH';
  return 'VIOLATION_OTHER';
}

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, token, count, details, eventType } = await request.json();
    if (!userID || !examID || !token) {
      return NextResponse.json({ forceSubmit: true, logged: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const normalizedEventType = normalizeViolationEventType(eventType);

    const session = await verifySessionUser(String(userID), String(token), {
      requireActive: true,
      requiredRole: 'Siswa',
    });
    if (!session) {
      return NextResponse.json({ forceSubmit: true, logged: false, message: 'Sesi tidak valid.' }, { status: 403 });
    }

    // Rate-limit log pelanggaran agar tidak spam jika event berulang cepat.
    const { data: recent } = await supabaseAdmin
      .from('logs')
      .select('created_at, details')
      .eq('user_id', userID)
      .eq('exam_id', examID)
      .gt('violation_count', 0)
      .order('created_at', { ascending: false })
      .limit(6);

    const nowMs = Date.now();
    let shouldLog = true;
    for (const row of (recent || []) as Array<{ created_at: string; details: string }>) {
      const parsed = parseExamLog(row.details);
      const legacyText = String(row.details || '').toLowerCase();
      const isViolationRow = parsed
        ? isViolationEvent(parsed)
        : (legacyText.includes('pindah tab') || legacyText.includes('pelanggaran'));
      if (!isViolationRow) continue;
      const createdMs = new Date(row.created_at).getTime();
      if (!Number.isNaN(createdMs) && (nowMs - createdMs) < VIOLATION_RATE_LIMIT_MS) {
        shouldLog = false;
        break;
      }
    }

    if (shouldLog) {
      const totalCount = Number.isFinite(Number(count)) ? Number(count) : 0;
      await supabaseAdmin.from('logs').insert({
        log_id: `LOG-VIO-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        user_id: userID,
        exam_id: examID,
        violation_count: 1,
        details: encodeExamLog({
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
        }),
      });
    }

    return NextResponse.json({ forceSubmit: true, logged: shouldLog });
  } catch {
    return NextResponse.json({ forceSubmit: true, logged: false });
  }
}
