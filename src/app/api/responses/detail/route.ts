// src/app/api/responses/detail/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { calculateScore, normalizeQuestionType } from '@/lib/scoring';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';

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

  const { data: response } = await supabaseAdmin
    .from('responses').select('*').eq('response_id', responseId).single();
  if (!response) return NextResponse.json({ error: 'Data tidak ditemukan.' }, { status: 404 });

  const { data: student } = await supabaseAdmin
    .from('users').select('nama, kelas').eq('user_id', response.user_id).single();

  const { data: questions } = await supabaseAdmin
    .from('questions').select('*').eq('exam_id', response.exam_id);

  const { data: exam } = await supabaseAdmin
    .from('exams').select('subject, kelas, start_date').eq('exam_id', response.exam_id).single();
  if (!canAccessExam(user, exam)) {
    return NextResponse.json({ error: 'Akses ditolak. Data ujian di luar assignment.' }, { status: 403 });
  }

  return NextResponse.json({ response, student, questions: questions || [], exam });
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
      .from('responses').select('*').eq('response_id', responseId).single();
    if (!response)
      return NextResponse.json({ success: false, message: 'Response tidak ditemukan.' });

    const { data: exam } = await supabaseAdmin
      .from('exams')
      .select('subject, kelas')
      .eq('exam_id', response.exam_id)
      .maybeSingle();
    if (!canAccessExam(user, exam)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Data ujian di luar assignment.' });
    }

    const { data: questions } = await supabaseAdmin
      .from('questions').select('*').eq('exam_id', response.exam_id);
    if (!questions || questions.length === 0)
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan.' });

    // Gabungkan answers_json dengan nilai esai guru
    const currentAnswers = (response.answers_json as Record<string, unknown>) || {};
    const updatedAnswers = { ...currentAnswers };

    // Simpan nilai esai di answers_json dengan prefix __essay_score__
    for (const [qid, val] of Object.entries(essayScores)) {
      const score = parseFloat(String(val));
      if (!isNaN(score) && score >= 0) {
        updatedAnswers[`__essay_score__${qid}`] = score;
      }
    }

    // Hitung ulang score total (otomatis + esai manual)
    const { maxPoints: nonEsaiMax, totalPoints: autoRawPoints } = calculateScore(questions as never[], currentAnswers);

    // Hitung total poin esai yang dinilai manual
    let esaiManualPoin = 0;
    let esaiMaxPoin = 0;
    for (const q of questions) {
      if (normalizeQuestionType(q.type) === 'ESAI') {
        const essayPoint = Number(q.point) > 0 ? Number(q.point) : 10;
        esaiMaxPoin += essayPoint;
        const manualVal = updatedAnswers[`__essay_score__${q.question_id}`];
        if (manualVal !== undefined) {
          const parsedVal = parseFloat(String(manualVal));
          if (Number.isFinite(parsedVal) && parsedVal >= 0) {
            esaiManualPoin += Math.min(essayPoint, parsedVal);
          }
        }
      }
    }

    const totalMaxPoints = nonEsaiMax + esaiMaxPoin;
    const finalScore = totalMaxPoints > 0
      ? Math.min(100, Math.round(((autoRawPoints + esaiManualPoin) / totalMaxPoints) * 100))
      : 0;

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
