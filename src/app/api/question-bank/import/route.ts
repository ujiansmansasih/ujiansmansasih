// src/app/api/question-bank/import/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifySession(userID: string, token: string) {
  if (!userID || !token) return null;
  const { data: users } = await supabaseAdmin
    .from('users')
    .select('role, session_token, is_active')
    .eq('user_id', userID)
    .limit(1);
  if (!users || users.length === 0) return null;
  const user = users[0];
  if (user.session_token !== token || !user.is_active || user.role === 'Siswa') return null;
  return user.role as string;
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, examId, bankIds } = await request.json();

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    if (!examId || !bankIds || bankIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih ujian dan soal terlebih dahulu.' });
    }

    // Ambil soal dari bank
    const { data: bankQuestions, error: fetchError } = await supabaseAdmin
      .from('question_bank')
      .select('*')
      .in('bank_id', bankIds);

    if (fetchError || !bankQuestions || bankQuestions.length === 0) {
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan di bank.' });
    }

    let imported = 0;
    for (const bq of bankQuestions) {
      const questionId = 'Q-' + Date.now() + '-' + Math.floor(Math.random() * 99999);
      
      const { error } = await supabaseAdmin.from('questions').insert({
        question_id: questionId,
        exam_id: examId,
        type: bq.type,
        content: bq.content,
        image_url: bq.image_url || '',
        options: bq.options,
        correct_answer: bq.correct_answer,
        is_required: bq.is_required,
        point: bq.point,
      });

      if (!error) imported++;
      // Delay kecil agar ID unik
      await new Promise(r => setTimeout(r, 15));
    }

    return NextResponse.json({ success: true, imported });
  } catch (err) {
    console.error('Import error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}