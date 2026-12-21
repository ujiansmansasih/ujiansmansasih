// src/app/api/exams/clone/route.ts
// Kloning / Duplikasi Ujian beserta seluruh butir soalnya

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { normalizePinSeed } from '@/lib/exam-pin';
import { getActiveJenisUjian } from '@/lib/jenis-ujian';
import { invalidateExamScheduleCache } from '@/lib/exam-schedule-cache';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, sourceExamId, newKelas, newStartDate, newEndDate, newSubject } = body;

    // Verifikasi akses Admin / Staff
    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    if (!sourceExamId) {
      return NextResponse.json({ success: false, message: 'Source examId wajib disertakan.' }, { status: 400 });
    }

    // 1. Ambil data ujian sumber
    const { data: sourceExam, error: srcError } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas, start_date, end_date, duration, shuffle_config, jenis_ujian')
      .eq('exam_id', sourceExamId)
      .single();

    if (srcError || !sourceExam) {
      return NextResponse.json({ success: false, message: 'Ujian sumber tidak ditemukan.' }, { status: 404 });
    }

    // 2. Generate new exam ID
    const subjectName = newSubject || sourceExam.subject;
    const cleanSubject = String(subjectName)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const randomNum = Math.floor(1000 + Math.random() * 9000);
    const newExamId = `EXM-${cleanSubject}_${randomNum}`;

    const startDate = newStartDate ? new Date(newStartDate) : new Date(sourceExam.start_date);
    const endDate = newEndDate ? new Date(newEndDate) : new Date(sourceExam.end_date);
    const now = new Date();
    const status = now >= startDate && now <= endDate ? 'Aktif' : 'Non-Aktif';

    const pinSeed = normalizePinSeed('');
    const activeJenisUjian = await getActiveJenisUjian();

    // 3. Insert new exam
    const { error: insertExamError } = await supabaseAdmin.from('exams').insert({
      exam_id: newExamId,
      subject: subjectName,
      kelas: newKelas !== undefined ? newKelas : sourceExam.kelas,
      start_date: startDate.toISOString(),
      end_date: endDate.toISOString(),
      duration: sourceExam.duration || 60,
      pin: pinSeed,
      status,
      shuffle_config: sourceExam.shuffle_config || { PG: true, PG_KOMPLEKS: true, BS: true, JODOH: true, Esai: true },
      jenis_ujian: sourceExam.jenis_ujian || activeJenisUjian,
    });

    if (insertExamError) {
      throw insertExamError;
    }
    invalidateExamScheduleCache();

    // 4. Ambil dan gandakan butir soal dari ujian sumber
    const { data: sourceQuestions, error: qError } = await supabaseAdmin
      .from('questions')
      .select('type, content, image_url, options, correct_answer, is_required, point')
      .eq('exam_id', sourceExamId)
      .order('created_at', { ascending: true });

    let clonedQuestionsCount = 0;

    if (!qError && sourceQuestions && sourceQuestions.length > 0) {
      const nowTimestamp = Date.now();
      const newQuestions = sourceQuestions.map((q, index) => ({
        question_id: `Q-${nowTimestamp}_${index}_${Math.random().toString(36).substring(2, 6)}`,
        exam_id: newExamId,
        type: q.type,
        content: q.content,
        image_url: q.image_url || '',
        options: q.options || [],
        correct_answer: q.correct_answer || '',
        is_required: q.is_required !== false,
        point: q.type === 'Esai' ? 0 : (q.point || 1),
      }));

      const { error: insertQError } = await supabaseAdmin.from('questions').insert(newQuestions);
      if (insertQError) {
        console.error('Failed to clone questions:', insertQError);
      } else {
        clonedQuestionsCount = newQuestions.length;
      }
    }

    return NextResponse.json({
      success: true,
      message: `Ujian berhasil diduplikasi dengan ID ${newExamId} (${clonedQuestionsCount} butir soal).`,
      newExamId,
      clonedQuestionsCount,
    });
  } catch (err) {
    console.error('Clone exam error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menduplikasi ujian: ' + String(err) }, { status: 500 });
  }
}
