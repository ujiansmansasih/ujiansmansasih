// src/app/api/responses/detail/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { calculateScoreWithManualEssays, normalizeQuestionType } from '@/lib/scoring';
import type { Question } from '@/types';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { formatClassCsvDisplay } from '@/lib/class-utils';

async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
}

function canAccessExam(
  user: { role: string; kelas: string | null },
  exam: { subject: string | null; kelas: string | null } | null
): boolean {
  if (!exam) return false;
  if (user.role === 'Admin' || user.role === 'Super Admin' || user.role === 'Kepala Sekolah') return true;
  if (user.role === 'Guru') {
    return canGuruAccessScope(user.kelas || '', exam.subject || '', exam.kelas || '');
  }
  return false;
}

// GET: Ambil detail jawaban siswa
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const responseId = searchParams.get('responseId');
  const userID     = searchParams.get('userID');
  const token      = searchParams.get('token');

  if (!responseId || !userID || !token)
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });

  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
  if (!user)
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });

  const { data: response, error: responseError } = await supabaseAdmin
    .from('responses')
    .select('response_id, user_id, exam_id, status, score, answers_json, start_time, submit_time')
    .eq('response_id', responseId)
    .single();
  if (responseError || !response) {
    return NextResponse.json({ error: 'Data tidak ditemukan.' }, { status: 404 });
  }

  const [{ data: student }, { data: questions }, { data: exam }] = await Promise.all([
    supabaseAdmin
      .from('users')
      .select('nama, kelas')
      .eq('user_id', response.user_id)
      .single(),
    supabaseAdmin
      .from('questions')
      .select('question_id, exam_id, type, content, image_url, options, correct_answer, is_required, point, created_at')
      .eq('exam_id', response.exam_id),
    supabaseAdmin
      .from('exams')
      .select('subject, kelas, start_date')
      .eq('exam_id', response.exam_id)
      .single(),
  ]);
  if (!canAccessExam(user, exam)) {
    return NextResponse.json({ error: 'Akses ditolak. Data ujian di luar assignment.' }, { status: 403 });
  }

  return NextResponse.json({
    response,
    student: student
      ? { ...student, kelas: formatClassCsvDisplay(student.kelas, ', ') || student.kelas }
      : student,
    questions: questions || [],
    exam: exam
      ? { ...exam, kelas: formatClassCsvDisplay(exam.kelas, ', ') || exam.kelas }
      : exam,
  });
}

// PATCH: Simpan nilai esai manual dari guru
export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, responseId, essayScores } = body;
    // essayScores: { [question_id]: number }

    const user = await verifySession(userID, token);
    if (!user)
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });

    if (!responseId || !essayScores || typeof essayScores !== 'object')
      return NextResponse.json({ success: false, message: 'Data tidak lengkap.' });

    // Ambil response + soal
    const { data: response } = await supabaseAdmin
      .from('responses')
      .select('response_id, exam_id, answers_json')
      .eq('response_id', responseId)
      .single();
    if (!response)
      return NextResponse.json({ success: false, message: 'Response tidak ditemukan.' });

    const [{ data: exam }, { data: questions }] = await Promise.all([
      supabaseAdmin
        .from('exams')
        .select('subject, kelas')
        .eq('exam_id', response.exam_id)
        .maybeSingle(),
      supabaseAdmin
        .from('questions')
        .select('question_id, type, content, options, correct_answer, point')
        .eq('exam_id', response.exam_id),
    ]);
    if (!canAccessExam(user, exam)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Data ujian di luar assignment.' });
    }
    if (!questions || questions.length === 0)
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan.' });

    // Gabungkan answers_json dengan nilai esai guru
    const currentAnswers = (response.answers_json as Record<string, unknown>) || {};
    const updatedAnswers = { ...currentAnswers };

    const essayQuestionIds = new Set(
      questions
        .filter((q) => normalizeQuestionType(q.type) === 'ESAI')
        .map((q) => String(q.question_id))
    );

    // Sinkronkan nilai esai di answers_json (hapus skor lama jika input dikosongkan)
    const essayScoreRecord = essayScores as Record<string, unknown>;
    for (const qid of essayQuestionIds) {
      const rawVal = essayScoreRecord[qid];
      if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
        delete updatedAnswers[`__essay_score__${qid}`];
        continue;
      }
      const parsed = parseFloat(String(rawVal));
      if (Number.isFinite(parsed) && parsed >= 0) {
        updatedAnswers[`__essay_score__${qid}`] = parsed;
      }
    }

    // Hitung ulang score total (otomatis + esai manual); fallback maks 10 poin per esai bila point=0
    const {
      score: finalScore,
      esaiManualPoin,
      nonEsaiMax,
    } = calculateScoreWithManualEssays(questions as unknown as Question[], updatedAnswers);

    // Update ke database
    const { error } = await supabaseAdmin
      .from('responses')
      .update({
        answers_json: updatedAnswers,
        score: finalScore,
      })
      .eq('response_id', responseId);

    if (error)
      return NextResponse.json({ success: false, message: 'Gagal menyimpan: ' + error.message });

    return NextResponse.json({ success: true, newScore: finalScore, esaiManualPoin, nonEsaiMax });
  } catch (err) {
    console.error('PATCH detail error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}
