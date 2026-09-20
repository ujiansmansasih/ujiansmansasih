// src/app/api/responses/results/route.ts
// Ambil hasil ujian semua siswa - migrasi dari getExamResults GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { formatDateTimeWib } from '@/lib/timezone';

// Helper: verifikasi session Admin/Guru
async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const examID = searchParams.get('examID');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!examID || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const user = await verifySession(userID, token);
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak. Sesi tidak valid atau bukan Admin/Guru.' }, { status: 403 });
  }

  const { data: exam } = await supabaseAdmin
    .from('exams')
    .select('subject, kelas')
    .eq('exam_id', examID)
    .maybeSingle();
  if (!exam) {
    return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
  }

  if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', exam.subject, exam.kelas)) {
    return NextResponse.json({ error: 'Akses ditolak. Ujian di luar mapel/kelas tugas Anda.' }, { status: 403 });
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
      startTime: formatDateTimeWib(r.start_time),
      submitTime: formatDateTimeWib(r.submit_time),
      status: r.status,
    };
  }).sort((a, b) => {
    const classCmp = String(a.class || '').localeCompare(String(b.class || ''), 'id', { numeric: true, sensitivity: 'base' });
    if (classCmp !== 0) return classCmp;
    return String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
  });

  return NextResponse.json(results);
}
