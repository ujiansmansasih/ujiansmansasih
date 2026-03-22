// src/app/api/exams/questions/route.ts
// GET soal ujian untuk siswa (tanpa kunci jawaban)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

function shuffleArray<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const examID = searchParams.get('examID');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!examID || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  // Validasi sesi
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('session_token')
    .eq('user_id', userID)
    .single();

  if (!user || user.session_token !== token) {
    return NextResponse.json({ error: 'Sesi habis. Login di perangkat lain terdeteksi.' });
  }

  // Cek status siswa untuk ujian ini
  const { data: existing } = await supabaseAdmin
    .from('responses')
    .select('answers_json, status')
    .eq('user_id', userID)
    .eq('exam_id', examID)
    .single();

  if (existing) {
    const st = String(existing.status).toLowerCase();
    if (st === 'completed') return NextResponse.json({ error: 'Anda sudah menyelesaikan ujian ini.' });
    if (st === 'curang') return NextResponse.json({ error: 'AKSES DITOLAK: Anda telah didiskualifikasi dari ujian ini.' });
  }

  const savedAnswers = existing?.answers_json || {};

  // Ambil soal (TANPA correct_answer)
  const { data: rawQuestions, error } = await supabaseAdmin
    .from('questions')
    .select('question_id, exam_id, type, content, image_url, options, is_required, point')
    .eq('exam_id', examID);

  if (error || !rawQuestions) {
    return NextResponse.json({ error: 'Gagal memuat soal.' }, { status: 500 });
  }

  // Ambil shuffle config ujian
  const { data: exam } = await supabaseAdmin
    .from('exams')
    .select('shuffle_config')
    .eq('exam_id', examID)
    .single();

  const shuffleCfg = exam?.shuffle_config || { PG: false, PG_KOMPLEKS: false, BS: false, JODOH: false, Esai: false };

  // Kelompokkan berdasarkan tipe
  const groups: Record<string, typeof rawQuestions> = {
    PG: [], PG_KOMPLEKS: [], BS: [], JODOH: [], Esai: []
  };

  for (const q of rawQuestions) {
    const t = String(q.type).trim();
    if (groups[t]) groups[t].push(q);
  }

  // Gabung semua soal dulu
  const allQuestions = [
    ...groups.PG,
    ...groups.PG_KOMPLEKS,
    ...groups.BS,
    ...groups.JODOH,
    ...groups.Esai,
  ];

  // Cek apakah ada minimal 1 tipe yang diaktifkan shuffle
  const anyShuffleOn = Object.values(shuffleCfg as Record<string, boolean>).some(v => v);

  // Jika shuffle aktif → acak semua soal sekaligus (tidak berurutan per tipe)
  // Jika shuffle off → tampilkan berurutan per tipe seperti biasa
  const finalQuestions = anyShuffleOn ? shuffleArray([...allQuestions]) : allQuestions;

  return NextResponse.json({ questions: finalQuestions, savedAnswers });
}