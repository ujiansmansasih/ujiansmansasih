// src/app/api/questions/route.ts
// CRUD soal — migrasi dari addQuestion, getQuestionsByExam, updateQuestion, deleteQuestion GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// GET: Ambil soal untuk admin/guru (DENGAN kunci jawaban)
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const examID = searchParams.get('examID');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!examID || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  // Verifikasi session (admin/guru saja)
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('role, session_token')
    .eq('user_id', userID)
    .single();

  if (!user || user.session_token !== token || user.role === 'Siswa') {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const { data, error } = await supabaseAdmin
    .from('questions')
    .select('*')
    .eq('exam_id', examID)
    .order('created_at');

  if (error) return NextResponse.json({ error: 'Gagal memuat soal.' }, { status: 500 });
  return NextResponse.json(data || []);
}

// POST: Tambah soal baru
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, examId, type, content, image, options, correct, isRequired, point } = body;

    // Verifikasi session
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('role, session_token')
      .eq('user_id', userID)
      .single();

    if (!user || user.session_token !== token || user.role === 'Siswa') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    const questionId = 'Q-' + Date.now();
    const parsedPoint = point ? parseFloat(String(point).replace(',', '.')) : 10;

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }

    const { error } = await supabaseAdmin.from('questions').insert({
      question_id: questionId,
      exam_id: examId,
      type,
      content,
      image_url: image || '',
      options: parsedOptions || [],
      correct_answer: correct || '',
      is_required: isRequired !== 'FALSE' && isRequired !== false,
      point: parsedPoint,
    });

    if (error) throw error;
    return NextResponse.json({ success: true, questionId });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal menambah soal: ' + String(err) });
  }
}

// PUT: Update soal
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, questionId, type, content, image, options, correct, isRequired, point } = body;

    const { data: user } = await supabaseAdmin
      .from('users')
      .select('role, session_token')
      .eq('user_id', userID)
      .single();

    if (!user || user.session_token !== token || user.role === 'Siswa') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }

    const parsedPoint = point ? parseFloat(String(point).replace(',', '.')) : 10;

    const { error } = await supabaseAdmin.from('questions').update({
      type,
      content,
      image_url: image || '',
      options: parsedOptions || [],
      correct_answer: correct || '',
      is_required: isRequired !== 'FALSE' && isRequired !== false,
      point: parsedPoint,
    }).eq('question_id', questionId);

    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal update soal: ' + String(err) });
  }
}

// DELETE: Hapus soal
export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, questionId } = await request.json();

    const { data: user } = await supabaseAdmin
      .from('users')
      .select('role, session_token')
      .eq('user_id', userID)
      .single();

    if (!user || user.session_token !== token || user.role === 'Siswa') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    await supabaseAdmin.from('questions').delete().eq('question_id', questionId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal hapus soal.' });
  }
}
