// src/app/api/monitor-reset/route.ts
// POST: Reset ujian siswa — hapus response agar siswa bisa masuk kembali

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifyAdmin(userID: string, token: string) {
  const { data } = await supabaseAdmin
    .from('users').select('role, session_token, is_active').eq('user_id', userID).single();
  return data && data.session_token === token && data.is_active && data.role === 'Admin';
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, responseId, userId, examId } = await request.json();

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    // Hapus response siswa agar bisa mulai ulang
    const { error } = await supabaseAdmin
      .from('responses').delete().eq('response_id', responseId);

    if (error) throw error;

    // Catat log reset
    await supabaseAdmin.from('logs').insert({
      log_id:          'LOG-RESET-' + Date.now(),
      user_id:         userId,
      exam_id:         examId,
      violation_count: 0,
      details:         `Ujian di-reset oleh Admin (${userID}) pada ${new Date().toLocaleString('id-ID')}`,
    }); // log gagal tidak perlu error

    return NextResponse.json({ success: true, message: 'Ujian siswa berhasil di-reset.' });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal reset: ' + String(err) });
  }
}