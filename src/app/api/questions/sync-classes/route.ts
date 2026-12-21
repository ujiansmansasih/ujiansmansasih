import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateExamScheduleCache, invalidateQuestionCountCache } from '@/lib/exam-schedule-cache';
import { buildQuestionMatchKey } from '@/lib/question-match';
import { normalizeClassToken, parseClassCsv } from '@/lib/class-utils';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      userID,
      token,
      sourceExamId,
      targetClasses,
      oldContent,
      questionData,
    } = body;

    if (!userID || !token || !sourceExamId || !Array.isArray(targetClasses) || targetClasses.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Parameter tidak lengkap: userID, token, sourceExamId, dan targetClasses wajib disertakan.',
      });
    }

    const user = await verifySessionUser(userID, token, { denyRoles: ['Siswa'] });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    // 1. Ambil data ujian sumber
    const { data: sourceExam, error: sourceErr } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas')
      .eq('exam_id', sourceExamId)
      .maybeSingle();

    if (sourceErr || !sourceExam) {
      return NextResponse.json({ success: false, message: 'Jadwal ujian sumber tidak ditemukan.' });
    }

    // 2. Ambil semua ujian lain yang memiliki mapel sama
    const { data: siblingExams } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas')
      .eq('subject', sourceExam.subject);

    const cleanTargets = Array.from(
      new Set(targetClasses.map((k: unknown) => String(k || '').trim()).filter(Boolean))
    );

    let replacedCount = 0;
    let insertedCount = 0;
    let addedToSourceCount = 0;
    const searchContent = String(oldContent || '').trim();

    const isEssay = questionData.type === 'Esai';
    const finalPoint = isEssay ? 0 : (questionData.point !== undefined ? Number(questionData.point) || 1 : 1);
    const finalImageUrl = questionData.image_url !== undefined ? questionData.image_url : (questionData.image || '');
    const finalCorrect = questionData.correct_answer !== undefined ? questionData.correct_answer : (questionData.correct || '');
    let finalOptions = questionData.options;
    if (typeof finalOptions === 'string') {
      try { finalOptions = JSON.parse(finalOptions); } catch { finalOptions = []; }
    }

    for (const targetClass of cleanTargets) {
      const targetCanonical = normalizeClassToken(targetClass);
      // Cari apakah ada jadwal ujian untuk kelas target ini
      const targetExam = siblingExams?.find((e: { exam_id: string; kelas: string }) => {
        const kList = parseClassCsv(e.kelas);
        return kList.includes(targetCanonical);
      });

      if (targetExam) {
        // Ambil semua soal dari ujian target
        const { data: examQuestions } = await supabaseAdmin
          .from('questions')
          .select('question_id, type, content, image_url, options')
          .eq('exam_id', targetExam.exam_id);

        const searchKeys = new Set(
          [
            searchContent
              ? buildQuestionMatchKey({
                  content: searchContent,
                  image_url: finalImageUrl,
                  type: questionData.type,
                  options: finalOptions,
                })
              : '',
            buildQuestionMatchKey({
              content: questionData.content,
              image_url: finalImageUrl,
              type: questionData.type,
              options: finalOptions,
            }),
          ].filter(Boolean)
        );

        const matchedQuestions = (examQuestions || []).filter((q: {
          question_id: string;
          content?: unknown;
          image_url?: unknown;
          type?: unknown;
          options?: unknown;
        }) => {
          const qKey = buildQuestionMatchKey(q);
          return qKey !== '' && searchKeys.has(qKey);
        });
        const matchedQ = matchedQuestions[0] || null;

        if (matchedQ) {
          // Otomatis gantikan soal lama dengan data baru (termasuk gambar baru)
          await supabaseAdmin
            .from('questions')
            .update({
              type: questionData.type,
              content: questionData.content,
              image_url: finalImageUrl,
              options: finalOptions,
              correct_answer: finalCorrect,
              is_required: questionData.is_required !== false,
              point: finalPoint,
            })
            .eq('question_id', matchedQ.question_id);

          if (matchedQuestions.length > 1) {
            const extraIds = matchedQuestions
              .slice(1)
              .map((q: { question_id: string }) => q.question_id)
              .filter(Boolean);
            if (extraIds.length > 0) {
              await supabaseAdmin.from('questions').delete().in('question_id', extraIds);
            }
          }
          replacedCount++;
        } else {
          // Tambahkan butir soal baru ke ujian target
          const newQId = 'QST-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
          await supabaseAdmin.from('questions').insert({
            question_id: newQId,
            exam_id: targetExam.exam_id,
            type: questionData.type,
            content: questionData.content,
            image_url: finalImageUrl,
            options: finalOptions,
            correct_answer: finalCorrect,
            is_required: questionData.is_required !== false,
            point: finalPoint,
          });
          insertedCount++;
        }
      } else {
        // Jika belum ada jadwal ujian terpisah untuk kelas target, gabungkan ke ujian sumber
        const currentClasses = (sourceExam.kelas || '')
          .split(',')
          .map((k: string) => k.trim())
          .filter(Boolean);

        if (!currentClasses.some((c: string) => normalizeClassToken(c) === targetCanonical)) {
          currentClasses.push(targetClass);
          await supabaseAdmin
            .from('exams')
            .update({ kelas: currentClasses.join(',') })
            .eq('exam_id', sourceExamId);
          addedToSourceCount++;
        }
      }
    }

    const summaryParts: string[] = [];
    if (replacedCount > 0) summaryParts.push(`${replacedCount} soal versi lama digantikan`);
    if (insertedCount > 0) summaryParts.push(`${insertedCount} soal baru ditambahkan`);
    if (addedToSourceCount > 0) summaryParts.push(`${addedToSourceCount} kelas digabungkan`);

    invalidateExamScheduleCache();
    invalidateQuestionCountCache();

    return NextResponse.json({
      success: true,
      replacedCount,
      insertedCount,
      addedToSourceCount,
      message: `Soal berhasil diterapkan ke kelas ${cleanTargets.join(', ')} (${summaryParts.join(', ') || 'selesai'}).`,
    });
  } catch (err) {
    console.error('Sync classes error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}
