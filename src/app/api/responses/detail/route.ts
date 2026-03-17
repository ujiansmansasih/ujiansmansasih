// src/app/api/responses/detail/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const responseId = searchParams.get('responseId');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!responseId || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const { data: user } = await supabaseAdmin
    .from('users').select('role, session_token').eq('user_id', userID).single();

  if (!user || user.session_token !== token || user.role === 'Siswa') {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  // Ambil response
  const { data: response } = await supabaseAdmin
    .from('responses').select('*').eq('response_id', responseId).single();

  if (!response) return NextResponse.json({ error: 'Data tidak ditemukan.' }, { status: 404 });

  // Ambil data siswa
  const { data: student } = await supabaseAdmin
    .from('users').select('nama, kelas').eq('user_id', response.user_id).single();

  // Ambil soal beserta kunci jawaban
  const { data: questions } = await supabaseAdmin
    .from('questions').select('*').eq('exam_id', response.exam_id);

  // Ambil data ujian
  const { data: exam } = await supabaseAdmin
    .from('exams').select('subject, kelas, start_date').eq('exam_id', response.exam_id).single();

  return NextResponse.json({
    response,
    student,
    questions: questions || [],
    exam,
  });
}