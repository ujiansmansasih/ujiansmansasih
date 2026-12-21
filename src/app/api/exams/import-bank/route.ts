// src/app/api/exams/import-bank/route.ts
// Import soal dari Bank Soal ke Ujian Terpilih (Mendukung Multi-Jadwal Ujian Sekaligus)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateQuestionCountCache } from '@/lib/exam-schedule-cache';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, examId, examIds, questionBankIds, mode = 'append' } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    const targetExamIds = Array.from(
      new Set(
        [
          examId ? String(examId).trim() : '',
          ...(Array.isArray(examIds) ? examIds.map((id) => String(id || '').trim()) : []),
        ].filter(Boolean)
      )
    );

    if (targetExamIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal satu jadwal ujian tujuan.' }, { status: 400 });
    }

    if (!Array.isArray(questionBankIds) || questionBankIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal satu butir soal dari Bank Soal untuk diimpor.' }, { status: 400 });
    }

    // 1. Ambil butir soal dari question_bank dengan pencarian ganda (bank_id dan id)
    const idList = Array.from(new Set(questionBankIds.map((v: unknown) => String(v || '').trim()).filter(Boolean)));

    const bankSelectCols = 'id, bank_id, type, content, image_url, options, correct_answer, is_required, point';
    const [byBankIdRes, byIdRes] = await Promise.all([
      supabaseAdmin.from('question_bank').select(bankSelectCols).in('bank_id', idList),
      (async () => {
        const numIds = idList.filter((v: string) => /^\d+$/.test(v)).map(Number);
        if (numIds.length > 0) {
          return supabaseAdmin.from('question_bank').select(bankSelectCols).in('id', numIds);
        }
        return { data: [] as Array<Record<string, unknown>>, error: null };
      })(),
    ]);

    const combinedMap = new Map<string, Record<string, unknown>>();
    (byBankIdRes.data || []).forEach((row) => {
      const key = String(row.bank_id || row.id || '');
      if (key) combinedMap.set(key, row);
    });
    (byIdRes.data || []).forEach((row) => {
      const key = String(row.bank_id || row.id || '');
      if (key) combinedMap.set(key, row);
    });

    const bankQuestions = Array.from(combinedMap.values());

    if (bankQuestions.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Butir soal dari Bank Soal tidak ditemukan. Silakan muat ulang halaman atau pilih ulang butir soal.',
      }, { status: 404 });
    }

    // 2. Ambil info ujian tujuan untuk laporan
    const { data: targetExams } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas')
      .in('exam_id', targetExamIds);

    const nowTimestamp = Date.now();

    // 3. Distribusikan butir soal ke masing-masing jadwal ujian tujuan
    for (const targetId of targetExamIds) {
      // Jika mode 'replace', hapus butir soal lama di ujian tersebut
      if (mode === 'replace') {
        await supabaseAdmin.from('questions').delete().eq('exam_id', targetId);
      }

      // Format dan insert ke tabel questions
      const newQuestions = bankQuestions.map((bq, index) => {
        let optionsList = bq.options;
        if (typeof optionsList === 'string') {
          try {
            optionsList = JSON.parse(optionsList);
          } catch {
            optionsList = [];
          }
        }

        const qType = String(bq.type || 'PG').trim() || 'PG';
        const isEssay = qType.toLowerCase() === 'esai' || qType.toLowerCase() === 'essay';

        return {
          question_id: `Q-${nowTimestamp}_${index}_${Math.random().toString(36).substring(2, 6)}`,
          exam_id: targetId,
          type: qType,
          content: bq.content || '',
          image_url: bq.image_url || bq.image || '',
          options: Array.isArray(optionsList) ? optionsList : [],
          correct_answer: bq.correct_answer || bq.correct || '',
          is_required: bq.is_required !== false,
          point: isEssay ? 0 : (Number(bq.point) > 0 ? Number(bq.point) : 1),
        };
      });

      if (newQuestions.length > 0) {
        const { error: insertError } = await supabaseAdmin.from('questions').insert(newQuestions);
        if (insertError) {
          throw insertError;
        }
      }
    }

    for (const targetId of targetExamIds) {
      invalidateQuestionCountCache(targetId);
    }

    const classesList = (targetExams || []).map((e) => e.kelas).filter(Boolean).join(', ');
    const message =
      targetExamIds.length > 1
        ? `Berhasil mengimpor ${bankQuestions.length} butir soal sekaligus ke ${targetExamIds.length} jadwal ujian (${classesList || targetExamIds.join(', ')}).`
        : `Berhasil mengimpor ${bankQuestions.length} butir soal dari Bank Soal ke ujian.`;

    return NextResponse.json({
      success: true,
      message,
      importedCount: bankQuestions.length,
      examCount: targetExamIds.length,
    });
  } catch (err) {
    console.error('Import from bank error:', err);
    return NextResponse.json({ success: false, message: 'Gagal mengimpor soal: ' + String(err) }, { status: 500 });
  }
}
