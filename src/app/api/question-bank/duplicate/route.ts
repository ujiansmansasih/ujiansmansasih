// src/app/api/question-bank/duplicate/route.ts
// Duplikasi / Kloning Butir Soal (1 Soal, Beberapa Soal Terpilih, atau Seluruh Soal) di Bank Soal ke Kelas Lain

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { syncBankQuestionsToKisiKisi } from '@/lib/kisi-sync';
import { buildQuestionMatchKey } from '@/lib/question-match';
import { expandClassQueryAliases, normalizeClassToken } from '@/lib/class-utils';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      userID,
      token,
      sourceBankId,
      sourceBankIds,
      targetKelas,
      targetKelasList,
      targetSubject,
      replaceExisting,
    } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' }, { status: 403 });
    }

    const requestedIds: string[] =
      Array.isArray(sourceBankIds) && sourceBankIds.length > 0
        ? Array.from(new Set(sourceBankIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)))
        : sourceBankId
        ? [String(sourceBankId).trim()].filter(Boolean)
        : [];

    if (requestedIds.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Pilih minimal satu butir soal sumber untuk dikloning.' },
        { status: 400 }
      );
    }

    const bankCols = 'bank_id, subject, kelas, type, content, image_url, options, correct_answer, is_required, point, jenis_ujian, tags';
    // 1. Ambil seluruh data butir soal sumber
    const { data: fetchedRows, error: fetchError } = await supabaseAdmin
      .from('question_bank')
      .select(bankCols)
      .in('bank_id', requestedIds);

    if (fetchError || !fetchedRows || fetchedRows.length === 0) {
      return NextResponse.json({ success: false, message: 'Butir soal sumber tidak ditemukan.' }, { status: 404 });
    }

    // Urutkan sesuai urutan requestedIds
    const rowById = new Map(fetchedRows.map((row) => [String(row.bank_id), row]));
    const sourceQuestions = requestedIds
      .map((id) => rowById.get(id))
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    if (sourceQuestions.length === 0) {
      return NextResponse.json({ success: false, message: 'Butir soal sumber tidak ditemukan.' }, { status: 404 });
    }

    // Verifikasi scope guru untuk setiap soal sumber
    if (user.role === 'Guru') {
      for (const sq of sourceQuestions) {
        if (!canGuruAccessScope(user.kelas || '', sq.subject, sq.kelas)) {
          return NextResponse.json(
            { success: false, message: `Akses ditolak. Soal "${sq.subject} (${sq.kelas})" di luar wilayah tugas Anda.` },
            { status: 403 }
          );
        }
      }
    }

    const activeJenisUjian = await getActiveJenisUjian();

    // Kumpulkan daftar kelas tujuan
    const rawTargetClasses =
      targetKelasList && Array.isArray(targetKelasList) && targetKelasList.length > 0
        ? targetKelasList
        : targetKelas !== undefined
        ? String(targetKelas)
            .split(',')
            .map((k: string) => k.trim())
            .filter(Boolean)
        : [sourceQuestions[0].kelas];

    const cleanTargets = Array.from(
      new Set(rawTargetClasses.map((k: unknown) => String(k || '').trim()).filter(Boolean))
    );

    if (cleanTargets.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Pilih minimal satu kelas tujuan untuk kloning.' },
        { status: 400 }
      );
    }

    let replacedCount = 0;
    let insertedCount = 0;
    let skippedSameClassCount = 0;
    const touchedSubjects = new Set<string>();

    // Kelompokkan soal sumber berdasarkan finalSubject agar query per (subject, tKelas) efisien
    const questionsBySubject = new Map<string, typeof sourceQuestions>();
    for (const sq of sourceQuestions) {
      const finalSubj = String(targetSubject || sq.subject || '').trim();
      if (!finalSubj) continue;
      touchedSubjects.add(finalSubj);
      const list = questionsBySubject.get(finalSubj) || [];
      list.push(sq);
      questionsBySubject.set(finalSubj, list);
    }

    const nowTs = Date.now();
    let seqCounter = 0;

    for (const [finalSubj, subjQuestions] of questionsBySubject.entries()) {
      for (const tKelas of cleanTargets) {
        const { data: existingRows } = await supabaseAdmin
          .from('question_bank')
          .select('bank_id, subject, kelas, type, content, image_url, options, correct_answer, is_required, point, jenis_ujian, tags')
          .ilike('subject', finalSubj)
          .in('kelas', expandClassQueryAliases(tKelas));

        const existingByKey = new Map<string, (typeof subjQuestions)[number][]>();
        for (const r of existingRows || []) {
          const key = buildQuestionMatchKey(r);
          if (!key) continue;
          const list = existingByKey.get(key) || [];
          list.push(r);
          existingByKey.set(key, list);
        }

        const rowsToInsert: Record<string, unknown>[] = [];

        for (const sourceQ of subjQuestions) {
          // Jika kelas tujuan sama persis dengan kelas asal soal dan mapel sama, lewati agar tidak menduplikasi diri sendiri
          if (
            normalizeClassToken(sourceQ.kelas) === normalizeClassToken(tKelas) &&
            String(sourceQ.subject || '').trim().toLowerCase() === finalSubj.toLowerCase()
          ) {
            skippedSameClassCount++;
            continue;
          }

          const isEssay = sourceQ.type === 'Esai';
          const finalPoint = isEssay
            ? 0
            : Number(sourceQ.point !== undefined && sourceQ.point !== null ? sourceQ.point : 1);
          const sourceKey = buildQuestionMatchKey(sourceQ);
          const matchedRows =
            replaceExisting !== false && sourceKey ? existingByKey.get(sourceKey) || [] : [];

          let matchIdx = -1;
          if (matchedRows.length > 0) {
            const sourceOptionsJson = JSON.stringify(sourceQ.options || []);
            const sourceImg = String(sourceQ.image_url || '').trim();
            matchIdx = matchedRows.findIndex(
              (r) =>
                r.type === sourceQ.type &&
                String(r.image_url || '').trim() === sourceImg &&
                JSON.stringify(r.options || []) === sourceOptionsJson,
            );
            if (matchIdx === -1) matchIdx = 0;
          }

          const primaryMatch = matchIdx >= 0 ? matchedRows.splice(matchIdx, 1)[0] : null;

          if (primaryMatch) {
            const { error: updateError } = await supabaseAdmin
              .from('question_bank')
              .update({
                subject: finalSubj,
                kelas: tKelas,
                type: sourceQ.type,
                content: sourceQ.content,
                image_url: sourceQ.image_url || '',
                options: sourceQ.options || [],
                correct_answer: sourceQ.correct_answer || '',
                is_required: sourceQ.is_required !== false,
                point: finalPoint,
                tags: sourceQ.tags || [],
                jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
              })
              .eq('bank_id', primaryMatch.bank_id);

            if (updateError) {
              throw updateError;
            }
            replacedCount++;
          } else {
            seqCounter++;
            const newBankId = `BNK-${nowTs}_${seqCounter}_${Math.random().toString(36).substring(2, 6)}`;
            const newRow = {
              bank_id: newBankId,
              subject: finalSubj,
              kelas: tKelas,
              type: sourceQ.type,
              content: sourceQ.content,
              image_url: sourceQ.image_url || '',
              options: sourceQ.options || [],
              correct_answer: sourceQ.correct_answer || '',
              is_required: sourceQ.is_required !== false,
              point: finalPoint,
              tags: sourceQ.tags || [],
              jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
              created_by: user.user_id || 'Guru',
            };
            rowsToInsert.push(newRow);
          }
        }

        if (rowsToInsert.length > 0) {
          const chunkSize = 100;
          for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
            const chunk = rowsToInsert.slice(i, i + chunkSize);
            const { error: insertError } = await supabaseAdmin.from('question_bank').insert(chunk);
            if (insertError) {
              throw insertError;
            }
            insertedCount += chunk.length;
          }
        }
      }
    }

    // Hitung total poin dan jumlah soal terkini untuk setiap kelas target (pada mapel utama)
    const primarySubject = String(targetSubject || sourceQuestions[0].subject || '').trim();
    const targetClassSummary: Record<string, { totalPoint: number; totalSoal: number }> = {};
    for (const tKelas of cleanTargets) {
      const { data: qList } = await supabaseAdmin
        .from('question_bank')
        .select('type, point')
        .eq('subject', primarySubject)
        .in('kelas', expandClassQueryAliases(tKelas));

      const tot = (qList || []).reduce(
        (sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)),
        0
      );
      targetClassSummary[tKelas] = {
        totalPoint: tot,
        totalSoal: (qList || []).length,
      };
    }

    // Sinkronkan otomatis ke Administrasi Soal (Kisi-Kisi Soal)
    if (touchedSubjects.size === 1) {
      await syncBankQuestionsToKisiKisi({
        subject: primarySubject,
        jenisUjian: activeJenisUjian,
        fallbackUserId: user.user_id,
      });
    } else {
      await syncBankQuestionsToKisiKisi({
        jenisUjian: activeJenisUjian,
        fallbackUserId: user.user_id,
      });
    }

    const summaryParts: string[] = [];
    if (insertedCount > 0) summaryParts.push(`${insertedCount} soal baru ditambahkan`);
    if (replacedCount > 0) summaryParts.push(`${replacedCount} soal diperbarui/disinkronkan`);
    if (skippedSameClassCount > 0 && insertedCount === 0 && replacedCount === 0) {
      summaryParts.push(`${skippedSameClassCount} soal dilewati karena kelas tujuan sama dengan kelas asal`);
    }

    const summaryText = Object.entries(targetClassSummary)
      .map(([k, s]) => `Kelas ${k}: ${s.totalSoal} soal (${s.totalPoint} poin)`)
      .join(' | ');

    const isSingle = sourceQuestions.length === 1;
    const firstQ = sourceQuestions[0];
    const singlePoint = firstQ.type === 'Esai' ? 0 : Number(firstQ.point ?? 1);

    const message = isSingle
      ? `Butir soal (${firstQ.type} - ${singlePoint} Poin) berhasil dikloning ke: ${cleanTargets.join(', ')}. Status sekarang -> ${summaryText}`
      : `${sourceQuestions.length} butir soal berhasil dikloning ke kelas: ${cleanTargets.join(', ')} (${summaryParts.join(', ')}). Status sekarang -> ${summaryText}`;

    return NextResponse.json({
      success: true,
      message,
      clonedQuestionCount: sourceQuestions.length,
      insertedCount,
      replacedCount,
      targetClasses: cleanTargets,
      summary: targetClassSummary,
    });
  } catch (err) {
    console.error('Duplicate bank question error:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal menduplikasi butir soal: ' + String(err) },
      { status: 500 }
    );
  }
}
