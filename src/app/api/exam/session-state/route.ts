// src/app/api/exam/session-state/route.ts
// Heartbeat status sesi ujian siswa agar bisa logout otomatis saat di-reset / dipaksa selesai.

import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUserDetailed } from '@/lib/auth-session';
import { checkRateLimit, userExamRateLimitKey } from '@/lib/rate-limit';
import { formatDeviceLabel, touchUserPresence } from '@/lib/presence';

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

    const [sessionResult, responseRes] = await Promise.all([
      verifySessionUserDetailed(userID, token, {
        attempts: 2,
        baseDelayMs: 150,
        requireActive: true,
        requiredRole: 'Siswa',
      }),
      supabaseAdmin
        .from('responses')
        .select('status')
        .eq('user_id', userID)
        .eq('exam_id', examID)
        .maybeSingle(),
    ]);

    if (responseRes.error) throw responseRes.error;
    const status = toLowerStatus(responseRes.data?.status as ResponseStatus | undefined);

    if (!sessionResult.valid) {
      const latestToken = String(sessionResult.user?.session_token || '').trim();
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

    const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));
    const activeStudent = sessionResult.user;
    after(async () => {
      await touchUserPresence({
        userId: activeStudent.user_id,
        role: activeStudent.role,
        kelas: activeStudent.kelas || '-',
        activity: status === 'completed' ? 'Melihat Hasil Ujian' : 'Sedang Ujian',
        currentPath: status === 'completed' ? '/exam/result' : '/exam',
        examId: examID,
        deviceLabel,
      });
    });

    return NextResponse.json({ success: true, action: 'keepalive' });
  } catch (err) {
    console.error('Session state verification error:', err);
    return NextResponse.json({
      success: false,
      action: 'keepalive',
      reason: 'verification_unavailable',
      message: 'Verifikasi sesi sementara gagal. Sistem akan mencoba lagi.',
      detail: String(err),
    }, { status: 503 });
  }
}
