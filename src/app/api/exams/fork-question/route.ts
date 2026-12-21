// src/app/api/exams/fork-question/route.ts
// Endpoint untuk memisahkan jadwal ujian & butir soal khusus untuk 1 kelas tertentu (Forking Ujian)
// Contoh: Ujian gabungan X-A, X-B, X-C diedit khusus untuk X-A (misal tambah gambar),
// kelas X-B dan X-C tetap menggunakan jadwal & soal asli tanpa perubahan.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateExamScheduleCache, invalidateQuestionCountCache } from '@/lib/exam-schedule-cache';
import {
  expandClassQueryAliases,
  formatClassTokenDisplay,
  normalizeClassToken,
} from '@/lib/class-utils';

function parseRequiredPoint(raw: unknown): number | null {
  const parsed = parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, sourceExamId, forkClass, questionId, questionData } = body;

    // 1. Verifikasi hak akses staf
    const user = await verifySessionUser(userID, token, {
      denyRoles: ['Siswa'],
      requireActive: true,
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    if (!sourceExamId || !forkClass) {
      return NextResponse.json({ success: false, message: 'sourceExamId dan forkClass wajib diisi.' }, { status: 400 });
    }

    // 2. Ambil data ujian asal
    const { data: sourceExam, error: examErr } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas, start_date, end_date, duration, status, pin, shuffle_config, jenis_ujian')
      .eq('exam_id', sourceExamId)
      .maybeSingle();

    if (examErr || !sourceExam) {
      return NextResponse.json({ success: false, message: 'Ujian sumber tidak ditemukan.' }, { status: 404 });
    }

    // Periksa daftar kelas pada ujian sumber
    const currentClasses = String(sourceExam.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    if (currentClasses.length <= 1) {
      return NextResponse.json({
        success: false,
        message: 'Ujian ini hanya memiliki 1 kelas (' + (currentClasses[0] || '-') + '), tidak perlu dipisahkan.',
      });
    }

    const cleanForkClass = formatClassTokenDisplay(forkClass);
    const targetForkCanonical = normalizeClassToken(cleanForkClass);
    if (!currentClasses.some((c) => normalizeClassToken(c) === targetForkCanonical)) {
      return NextResponse.json({
        success: false,
        message: `Kelas ${cleanForkClass} tidak terdaftar pada jadwal ujian sumber.`,
      });
    }

    // 3. Pisahkan kelas sumber: kurangi forkClass dari ujian asal
    const remainingClasses = currentClasses.filter((c) => normalizeClassToken(c) !== targetForkCanonical);
    const { error: updateSourceErr } = await supabaseAdmin
      .from('exams')
      .update({
        kelas: remainingClasses.join(','),
      })
      .eq('exam_id', sourceExamId);

    if (updateSourceErr) {
      return NextResponse.json({
        success: false,
        message: 'Gagal memperbarui ujian asal: ' + updateSourceErr.message,
      });
    }

    // 4. Buat ujian baru khusus untuk forkClass
    const newExamId = 'EXM-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    const { error: insertExamErr } = await supabaseAdmin.from('exams').insert({
      exam_id: newExamId,
      subject: sourceExam.subject,
      kelas: cleanForkClass,
      start_date: sourceExam.start_date,
      end_date: sourceExam.end_date,
      duration: sourceExam.duration,
      status: sourceExam.status,
      pin: sourceExam.pin,
      shuffle_config: sourceExam.shuffle_config,
      jenis_ujian: sourceExam.jenis_ujian,
    });

    if (insertExamErr) {
      // Rollback kelas sumber jika gagal
      await supabaseAdmin.from('exams').update({ kelas: currentClasses.join(',') }).eq('exam_id', sourceExamId);
      return NextResponse.json({
        success: false,
        message: 'Gagal membuat jadwal ujian baru: ' + insertExamErr.message,
      });
    }

    // 5. Salin seluruh soal dari sourceExamId ke newExamId
    const { data: sourceQuestions, error: qErr } = await supabaseAdmin
      .from('questions')
      .select('question_id, type, content, image_url, options, correct_answer, is_required, point')
      .eq('exam_id', sourceExamId)
      .order('created_at');

    if (qErr) {
      return NextResponse.json({
        success: false,
        message: 'Gagal membaca butir soal sumber: ' + qErr.message,
      });
    }

    const isEssay = questionData?.type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseRequiredPoint(questionData?.point);

    let parsedOptions = questionData?.options;
    if (typeof parsedOptions === 'string') {
      try {
        parsedOptions = JSON.parse(parsedOptions);
      } catch {
        parsedOptions = [];
      }
    }

    const newQuestionsToInsert = [];
    let targetQuestionApplied = false;

    for (const q of sourceQuestions || []) {
      if (questionId && q.question_id === questionId) {
        // Ini adalah butir soal yang diedit (misal diberi gambar)
        newQuestionsToInsert.push({
          question_id: 'Q-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
          exam_id: newExamId,
          type: questionData?.type || q.type,
          content: questionData?.content !== undefined ? questionData.content : q.content,
          image_url:
            questionData?.image_url !== undefined
              ? questionData.image_url
              : questionData?.image !== undefined
              ? questionData.image
              : q.image_url,
          options: parsedOptions !== undefined ? parsedOptions : q.options,
          correct_answer:
            questionData?.correct_answer !== undefined
              ? questionData.correct_answer
              : questionData?.correct !== undefined
              ? questionData.correct
              : q.correct_answer,
          is_required:
            questionData?.is_required !== undefined
              ? questionData.is_required
              : q.is_required,
          point: isEssay ? 0 : (parsedPoint !== null ? parsedPoint : q.point),
        });
        targetQuestionApplied = true;
      } else {
        // Butir soal lainnya diduplikasi apa adanya
        newQuestionsToInsert.push({
          question_id: 'Q-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
          exam_id: newExamId,
          type: q.type,
          content: q.content,
          image_url: q.image_url || '',
          options: q.options || [],
          correct_answer: q.correct_answer || '',
          is_required: q.is_required,
          point: q.point,
        });
      }
    }

    // Jika ini adalah penambahan soal baru (bukan edit soal yang ada)
    if (!questionId && questionData && !targetQuestionApplied) {
      newQuestionsToInsert.push({
        question_id: 'Q-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
        exam_id: newExamId,
        type: questionData.type || 'PG',
        content: questionData.content || '',
        image_url: questionData.image_url || questionData.image || '',
        options: parsedOptions || [],
        correct_answer: questionData.correct_answer || questionData.correct || '',
        is_required: questionData.is_required !== false,
        point: isEssay ? 0 : (parsedPoint || 1),
      });
    }

    if (newQuestionsToInsert.length > 0) {
      const { error: insertQErr } = await supabaseAdmin.from('questions').insert(newQuestionsToInsert);
      if (insertQErr) {
        console.error('Gagal memasukkan butir soal ujian baru:', insertQErr);
      }
    }

    // 6. Migrasikan sesi / riwayat siswa dari kelas forkClass jika ada
    try {
      const { data: students } = await supabaseAdmin
        .from('users')
        .select('user_id')
        .in('kelas', expandClassQueryAliases(cleanForkClass));

      const studentIds = students?.map((s) => s.user_id) || [];
      if (studentIds.length > 0) {
        await supabaseAdmin
          .from('exam_results')
          .update({ exam_id: newExamId })
          .eq('exam_id', sourceExamId)
          .in('student_id', studentIds);

        await supabaseAdmin
          .from('student_exam_sessions')
          .update({ exam_id: newExamId })
          .eq('exam_id', sourceExamId)
          .in('student_id', studentIds);
      }
    } catch (e) {
      console.warn('Gagal migrasi riwayat sesi siswa:', e);
    }

    invalidateExamScheduleCache();
    invalidateQuestionCountCache(newExamId);

    return NextResponse.json({
      success: true,
      newExamId,
      forkClass: cleanForkClass,
      remainingClasses,
      message: `Jadwal ujian berhasil dipisahkan khusus untuk kelas ${cleanForkClass}. Kelas lain (${remainingClasses.join(', ')}) tetap menggunakan paket soal lama tanpa perubahan.`,
    });
  } catch (err) {
    console.error('Fork question error:', err);
    return NextResponse.json({ success: false, message: 'Terjadi kesalahan: ' + String(err) });
  }
}
