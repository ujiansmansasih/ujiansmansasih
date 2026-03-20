// src/app/api/monitor-students/route.ts
// GET: Ambil status semua siswa dalam satu ujian untuk monitor real-time

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifyAdmin(userID: string, token: string) {
  const { data } = await supabaseAdmin
    .from('users').select('role, session_token, is_active').eq('user_id', userID).single();
  return data && data.session_token === token && data.is_active && data.role === 'Admin';
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token  = searchParams.get('token')  || '';
    const examId = searchParams.get('examId') || '';

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    if (!examId)  return NextResponse.json({ error: 'examId diperlukan.' }, { status: 400 });

    // Ambil data ujian untuk info kelas dan total soal
    const { data: exam } = await supabaseAdmin
      .from('exams').select('kelas, exam_id').eq('exam_id', examId).single();
    if (!exam) return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });

    // Total soal ujian
    const { count: totalQ } = await supabaseAdmin
      .from('questions').select('*', { count: 'exact', head: true }).eq('exam_id', examId);

    // Ambil semua siswa yang sesuai kelas ujian
    const kelasList = String(exam.kelas).split(',').map((k: string) => k.trim());
    const { data: allStudents } = await supabaseAdmin
      .from('users')
      .select('user_id, nama, kelas')
      .eq('role', 'Siswa')
      .eq('is_active', true)
      .in('kelas', kelasList);

    // Ambil semua response untuk ujian ini
    const { data: responses } = await supabaseAdmin
      .from('responses')
      .select('response_id, user_id, status, start_time, submit_time, score, answers_json')
      .eq('exam_id', examId);

    // Ambil data pelanggaran (logs)
    const { data: logs } = await supabaseAdmin
      .from('logs')
      .select('user_id, violation_count')
      .eq('exam_id', examId);

    // Hitung total pelanggaran per siswa
    const violationMap: Record<string, number> = {};
    const logList = (logs || []) as Array<{ user_id: string; violation_count: number }>;
    for (const log of logList) {
      violationMap[log.user_id] = (violationMap[log.user_id] || 0) + (log.violation_count || 1);
    }

    // Map response per user
    type RespItem = { response_id: string; user_id: string; status: string; start_time: string; submit_time: string; score: number; answers_json: unknown; };
    const responseMap: Record<string, RespItem> = {};
    for (const r of (responses || []) as RespItem[]) {
      responseMap[r.user_id] = r;
    }

    // Gabungkan data siswa + response
    const result = (allStudents || []).map(student => {
      const resp = responseMap[student.user_id];

      if (!resp) {
        return {
          response_id:     '',
          user_id:         student.user_id,
          nama:            student.nama,
          kelas:           student.kelas,
          exam_id:         examId,
          status:          'Belum Mulai' as const,
          start_time:      '',
          submit_time:     '',
          score:           0,
          violation_count: violationMap[student.user_id] || 0,
          answers_count:   0,
          total_questions: totalQ || 0,
        };
      }

      // Hitung jawaban yang sudah diisi
      let answersCount = 0;
      try {
        const answers = typeof resp.answers_json === 'object' ? resp.answers_json : JSON.parse(String(resp.answers_json || '{}'));
        answersCount = Object.values(answers as Record<string, unknown>).filter(v => v !== null && v !== '' && v !== undefined).length;
      } catch { answersCount = 0; }

      return {
        response_id:     resp.response_id,
        user_id:         student.user_id,
        nama:            student.nama,
        kelas:           student.kelas,
        exam_id:         examId,
        status:          resp.status as 'In Progress' | 'Completed' | 'Curang',
        start_time:      resp.start_time || '',
        submit_time:     resp.submit_time || '',
        score:           resp.score || 0,
        violation_count: violationMap[student.user_id] || 0,
        answers_count:   answersCount,
        total_questions: totalQ || 0,
      };
    });

    // Urutkan: In Progress dulu, lalu Belum Mulai, lalu Completed, lalu Curang
    const ORDER: Record<string, number> = { 'In Progress': 0, 'Belum Mulai': 1, 'Completed': 2, 'Curang': 3 };
    result.sort((a, b) => (ORDER[a.status] ?? 4) - (ORDER[b.status] ?? 4));

    return NextResponse.json(result);
  } catch (err) {
    console.error('[monitor/students]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}