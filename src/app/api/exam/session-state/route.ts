// src/app/api/exam/session-state/route.ts
// Heartbeat status sesi ujian siswa agar bisa logout otomatis saat di-reset / dipaksa selesai.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { checkRateLimit, userExamRateLimitKey } from '@/lib/rate-limit';

type ResponseStatus = 'In Progress' | 'Completed' | 'Curang' | string;

function toLowerStatus(status: ResponseStatus | null | undefined): string {
  return String(status || '').trim().toLowerCase();
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';
    const examID = searchParams.get('examID') || '';

    if (!userID || !token || !examID) {
      return NextResponse.json({ success: false, action: 'logout', reason: 'invalid_session', message: 'Parameter sesi tidak lengkap.' }, { status: 400 });
    }

    const rate = checkRateLimit(userExamRateLimitKey(userID, examID), {
      prefix: 'exam-session-state',
      windowMs: 60000,
      max: 4,
    });
    if (!rate.allowed) {
      return NextResponse.json({
        success: true,
        action: 'keepalive',
        rateLimited: true,
        retryAfterSeconds: rate.retryAfterSeconds,
      }, {
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      });
    }

    // Increase retry attempts for session verification due to Supabase free tier resource exhaustion
    const session = await verifySessionUser(userID, token, {
      attempts: 7,          // Increased from 5 to 7 for better resilience
      baseDelayMs: 200,     // Exponential backoff: 200ms, 400ms, 800ms, ...
      requireActive: true,
      requiredRole: 'Siswa',
    });

    const { data: response, error: responseError } = await supabaseAdmin
      .from('responses')
      .select('status')
      .eq('user_id', userID)
      .eq('exam_id', examID)
      .maybeSingle();
    if (responseError) throw responseError;
    const status = toLowerStatus(response?.status as ResponseStatus | undefined);

    const { data: userRow, error: userError } = await supabaseAdmin
      .from('users')
      .select('session_token')
      .eq('user_id', userID)
      .maybeSingle();
    if (userError) throw userError;
    const latestToken = String(userRow?.session_token || '').trim();

    if (!session) {
      if (status === 'curang') {
        return NextResponse.json({
          success: false,
          action: 'logout',
          reason: 'force_submit',
          message: 'Ujian Anda dihentikan oleh admin karena pelanggaran. Login diblokir sampai data rekap dihapus.',
        });
      }
      if (status === 'in progress' && latestToken === '') {
        return NextResponse.json({
          success: false,
          action: 'logout',
          reason: 'reset',
          message: 'Sesi ujian Anda di-reset oleh admin. Silakan login ulang untuk melanjutkan.',
        });
      }
      return NextResponse.json({
        success: false,
        action: 'logout',
        reason: 'invalid_session',
        message: 'Sesi Anda berakhir. Silakan login ulang.',
      });
    }

    if (status === 'curang') {
      return NextResponse.json({
        success: false,
        action: 'logout',
        reason: 'blocked_curang',
        message: 'Akses ujian ditutup karena pelanggaran. Hubungi admin.',
      });
    }

    return NextResponse.json({ success: true, action: 'keepalive' });
  } catch (err) {
    console.error('Session state verification error:', err);
    // Return 503 for transient server errors instead of 400
    // This signals client to retry instead of logging out
    return NextResponse.json({
      success: false,
      action: 'keepalive',
      reason: 'verification_unavailable',
      message: 'Verifikasi sesi sementara gagal. Sistem akan mencoba lagi.',
      detail: String(err),
    }, { status: 503 });
  }
}
