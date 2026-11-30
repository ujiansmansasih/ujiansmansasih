// src/app/api/monitor-reset/route.ts
// POST: Reset sesi siswa - siswa bisa login ulang, jawaban tetap tersimpan

import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { encodeExamLog } from '@/lib/exam-log';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { removeUserPresence } from '@/lib/presence';

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah', 'Guru'],
  });
  return Boolean(user);
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, responseId, userId, examId } = await request.json();

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    // Tidak hapus response, hanya reset status ke 'In Progress'
    // Jawaban yang sudah diisi tetap tersimpan di answers_json
    const { error: respErr } = await supabaseAdmin
      .from('responses')
      .update({
        status:      'In Progress',
        submit_time: null,
      })
      .eq('response_id', responseId);

    if (respErr) throw respErr;

    // Reset session_token siswa agar token lama tidak bisa dipakai
    // (siswa harus login ulang untuk dapat token baru)
    const { error: userErr } = await supabaseAdmin
      .from('users')
      .update({ session_token: '' })
      .eq('user_id', userId);

    if (userErr) throw userErr;

    invalidateMonitorCache(String(examId || ''));
    await removeUserPresence(String(userId || ''));

    // Catat log reset
    try {
      await supabaseAdmin.from('logs').insert({
        log_id:          `LOG-RESET-${Date.now()}-${randomUUID().slice(0, 8)}`,
        user_id:         userId,
        exam_id:         examId,
        violation_count: 0,
        details: encodeExamLog({
          eventType: 'MONITOR_RESET',
          source: 'monitor-admin',
          message: `Sesi ujian di-reset oleh ${userID}. Jawaban tetap tersimpan, siswa dapat login ulang untuk melanjutkan.`,
          meta: {
            adminUserID: userID,
            responseId,
            resetAt: new Date().toISOString(),
          },
        }),
      });
    } catch { /* log gagal tidak perlu error */ }

    return NextResponse.json({
      success: true,
      message: 'Sesi siswa berhasil di-reset. Jawaban tetap tersimpan. Siswa dapat login ulang untuk melanjutkan ujian.',
    });

  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal reset: ' + String(err) });
  }
}
