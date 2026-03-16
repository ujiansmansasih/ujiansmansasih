// src/app/api/responses/results/route.ts
// Ambil hasil ujian semua siswa — migrasi dari getExamResults GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// Helper: verifikasi session Admin/Guru
async function verifySession(userID: string, token: string) {
  const { data } = await supabaseAdmin
    .from('users')
    .select('role, session_token, is_active')
    .eq('user_id', userID)
    .single();

  if (!data || data.session_token !== token || !data.is_active) return null;
  if (data.role === 'Siswa') return null;
  return data.role;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const examID = searchParams.get('examID');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!examID || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const role = await verifySession(userID, token);
  if (!role) {
    return NextResponse.json({ error: 'Akses ditolak. Sesi tidak valid atau bukan Admin/Guru.' }, { status: 403 });
  }

  // Ambil semua respons + data user (join manual)
  const { data: responses, error } = await supabaseAdmin
    .from('responses')
    .select('*')
    .eq('exam_id', examID);

  if (error) return NextResponse.json({ error: 'Gagal memuat data.' }, { status: 500 });

  // Ambil mapping user
  const { data: users } = await supabaseAdmin
    .from('users')
    .select('user_id, nama, kelas');

  const userMap: Record<string, { nama: string; kelas: string }> = {};
  (users || []).forEach(u => {
    userMap[u.user_id] = { nama: u.nama, kelas: u.kelas };
  });

  const results = (responses || []).map(r => {
    const info = userMap[r.user_id] || { nama: 'Unknown', kelas: '-' };
    return {
      responseId: r.response_id,
      studentId: r.user_id,
      name: info.nama,
      class: info.kelas,
      examId: r.exam_id,
      answers: r.answers_json,
      score: r.score,
      startTime: r.start_time ? new Date(r.start_time).toLocaleString('id-ID') : '-',
      submitTime: r.submit_time ? new Date(r.submit_time).toLocaleString('id-ID') : '-',
      status: r.status,
    };
  });

  return NextResponse.json(results);
}
