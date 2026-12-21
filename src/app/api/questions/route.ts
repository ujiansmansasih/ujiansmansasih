// src/app/api/questions/route.ts
// CRUD soal - migrasi dari addQuestion, getQuestionsByExam, updateQuestion, deleteQuestion GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateQuestionCountCache } from '@/lib/exam-schedule-cache';

async function verifyStaff(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 4,
    baseDelayMs: 180,
  });
}

function parseRequiredPoint(raw: unknown): number | null {
  const parsed = parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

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
  const user = await verifyStaff(userID, token);
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const { data, error } = await supabaseAdmin
    .from('questions')
    .select('question_id, exam_id, type, content, image_url, options, correct_answer, is_required, point, created_at')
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
    const user = await verifyStaff(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    if (!examId || !type) {
      return NextResponse.json({ success: false, message: 'ID Ujian dan Tipe Soal wajib diisi.' });
    }

    const questionId = `Q-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const isEssay = type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseRequiredPoint(point);
    if (!isEssay && (parsedPoint === null || parsedPoint <= 0)) {
      return NextResponse.json({ success: false, message: 'Bobot nilai wajib diisi dan harus lebih dari 0.' });
    }

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }

    const correctValue = correct !== undefined ? correct : (body.correct_answer || '');
    const requiredValue = isRequired !== undefined
      ? (isRequired !== 'FALSE' && isRequired !== false)
      : (body.is_required !== false);

    const { error } = await supabaseAdmin.from('questions').insert({
      question_id: questionId,
      exam_id: examId,
      type,
      content,
      image_url: image || body.image_url || '',
      options: parsedOptions || [],
      correct_answer: correctValue,
      is_required: requiredValue,
      point: parsedPoint,
    });

    if (error) throw error;
    invalidateQuestionCountCache(examId);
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

    const user = await verifyStaff(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }

    const isEssay = type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseRequiredPoint(point);
    if (!isEssay && (parsedPoint === null || parsedPoint <= 0)) {
      return NextResponse.json({ success: false, message: 'Bobot nilai wajib diisi dan harus lebih dari 0.' });
    }

    const correctValue = correct !== undefined ? correct : (body.correct_answer || '');
    const requiredValue = isRequired !== undefined
      ? (isRequired !== 'FALSE' && isRequired !== false)
      : (body.is_required !== false);

    const { error } = await supabaseAdmin.from('questions').update({
      type,
      content,
      image_url: image || body.image_url || '',
      options: parsedOptions || [],
      correct_answer: correctValue,
      is_required: requiredValue,
      point: parsedPoint,
    }).eq('question_id', questionId);

    if (error) throw error;
    invalidateQuestionCountCache();
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal update soal: ' + String(err) });
  }
}

// DELETE: Hapus soal (single, batch, atau semua soal dalam ujian)
export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, questionId, questionIds, examId, deleteAll } = await request.json();

    const user = await verifyStaff(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    // 1. Hapus semua soal dalam satu ujian jika deleteAll = true
    if (deleteAll && examId) {
      const { error, count } = await supabaseAdmin
        .from('questions')
        .delete({ count: 'exact' })
        .eq('exam_id', examId);
      if (error) throw error;
      invalidateQuestionCountCache(examId);
      return NextResponse.json({ success: true, count: count || 0, message: 'Semua soal dalam ujian berhasil dihapus.' });
    }

    // 2. Hapus banyak soal sekaligus (batch)
    if (Array.isArray(questionIds) && questionIds.length > 0) {
      const { error, count } = await supabaseAdmin
        .from('questions')
        .delete({ count: 'exact' })
        .in('question_id', questionIds);
      if (error) throw error;
      invalidateQuestionCountCache(examId || undefined);
      return NextResponse.json({ success: true, count: count || questionIds.length, message: `${questionIds.length} soal berhasil dihapus.` });
    }

    // 3. Hapus single soal
    if (questionId) {
      const { error } = await supabaseAdmin
        .from('questions')
        .delete()
        .eq('question_id', questionId);
      if (error) throw error;
      invalidateQuestionCountCache(examId || undefined);
      return NextResponse.json({ success: true, message: 'Soal berhasil dihapus.' });
    }

    return NextResponse.json({ success: false, message: 'Parameter ID soal tidak valid.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal hapus soal: ' + String(err) }, { status: 500 });
  }
}
