// src/app/api/question-bank/duplicate/route.ts
// Duplikasi / Kloning Butir Soal di Bank Soal ke Kelas Lain secara Ketat & Presisi

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';

export const dynamic = 'force-dynamic';

function cleanContent(str: string): string {
  return String(str || '')
    .replace(/<[^>]*>/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, sourceBankId, targetKelas, targetKelasList, targetSubject, replaceExisting } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' }, { status: 403 });
    }

    if (!sourceBankId) {
      return NextResponse.json({ success: false, message: 'sourceBankId wajib disertakan.' }, { status: 400 });
    }

    // 1. Ambil data butir soal sumber secara lengkap
    const { data: sourceQ, error: fetchError } = await supabaseAdmin
      .from('question_bank')
      .select('*')
      .eq('bank_id', sourceBankId)
      .maybeSingle();

    if (fetchError || !sourceQ) {
      return NextResponse.json({ success: false, message: 'Butir soal sumber tidak ditemukan.' }, { status: 404 });
    }

    // Verifikasi scope guru
    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', sourceQ.subject, sourceQ.kelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Soal ini di luar wilayah tugas Anda.' }, { status: 403 });
    }

    const finalSubject = targetSubject || sourceQ.subject;
    const activeJenisUjian = await getActiveJenisUjian();
    const isEssay = sourceQ.type === 'Esai';
    // Poin harus presisi sama dengan soal sumber
    const finalPoint = isEssay ? 0 : Number(sourceQ.point !== undefined && sourceQ.point !== null ? sourceQ.point : 1);
    const sourceClean = cleanContent(sourceQ.content);

    // Kumpulkan daftar kelas tujuan
    const rawTargetClasses =
      targetKelasList && Array.isArray(targetKelasList) && targetKelasList.length > 0
        ? targetKelasList
        : targetKelas !== undefined
        ? String(targetKelas).split(',').map((k: string) => k.trim()).filter(Boolean)
        : [sourceQ.kelas];

    const cleanTargets = Array.from(new Set(rawTargetClasses.map((k: unknown) => String(k || '').trim()).filter(Boolean)));

    if (cleanTargets.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal satu kelas tujuan untuk kloning.' }, { status: 400 });
    }

    let replacedCount = 0;
    let insertedCount = 0;
    const targetStatusList: Array<{ kelas: string; action: 'replaced' | 'inserted'; point: number }> = [];

    for (const tKelas of cleanTargets) {
      // Ambil seluruh soal mapel tersebut di kelas tujuan untuk matching secara akurat
      const { data: existingRows } = await supabaseAdmin
        .from('question_bank')
        .select('*')
        .eq('subject', finalSubject)
        .eq('kelas', tKelas);

      let matchedRow: typeof sourceQ | null = null;

      if (replaceExisting !== false && existingRows && existingRows.length > 0) {
        matchedRow = existingRows.find((r) => cleanContent(r.content) === sourceClean) || null;
      }

      if (matchedRow) {
        // Soal sudah ada di kelas tujuan -> SINKRONKAN agar isi, opsi, kunci, dan POIN sama persis!
        const { error: updateError } = await supabaseAdmin
          .from('question_bank')
          .update({
            type: sourceQ.type,
            content: sourceQ.content,
            image_url: sourceQ.image_url || '',
            options: sourceQ.options || [],
            correct_answer: sourceQ.correct_answer || '',
            is_required: sourceQ.is_required !== false,
            point: finalPoint,
            tags: sourceQ.tags || [],
            question_level: sourceQ.question_level || '-',
            question_difficulty: sourceQ.question_difficulty || '-',
            jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
          })
          .eq('bank_id', matchedRow.bank_id);

        if (updateError) {
          throw updateError;
        }
        replacedCount++;
        targetStatusList.push({ kelas: tKelas, action: 'replaced', point: finalPoint });
      } else {
        // Soal belum ada di kelas tujuan -> INSERT baru dengan nilai dan poin yang persis sama
        const newBankId = `BNK-${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        const { error: insertError } = await supabaseAdmin.from('question_bank').insert({
          bank_id: newBankId,
          subject: finalSubject,
          kelas: tKelas,
          type: sourceQ.type,
          content: sourceQ.content,
          image_url: sourceQ.image_url || '',
          options: sourceQ.options || [],
          correct_answer: sourceQ.correct_answer || '',
          is_required: sourceQ.is_required !== false,
          point: finalPoint,
          tags: sourceQ.tags || [],
          question_level: sourceQ.question_level || '-',
          question_difficulty: sourceQ.question_difficulty || '-',
          jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
          created_by: user.user_id || 'Guru',
        });

        if (insertError) {
          throw insertError;
        }
        insertedCount++;
        targetStatusList.push({ kelas: tKelas, action: 'inserted', point: finalPoint });
      }
    }

    // Hitung total poin dan jumlah soal terkini untuk setiap kelas target
    const targetClassSummary: Record<string, { totalPoint: number; totalSoal: number }> = {};
    for (const tKelas of cleanTargets) {
      const { data: qList } = await supabaseAdmin
        .from('question_bank')
        .select('type, point')
        .eq('subject', finalSubject)
        .eq('kelas', tKelas);

      const tot = (qList || []).reduce(
        (sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)),
        0
      );
      targetClassSummary[tKelas] = {
        totalPoint: tot,
        totalSoal: (qList || []).length,
      };
    }

    const summaryParts: string[] = [];
    if (replacedCount > 0) summaryParts.push(`${replacedCount} soal diperbarui/disinkronkan`);
    if (insertedCount > 0) summaryParts.push(`${insertedCount} butir baru ditambahkan`);

    const summaryText = Object.entries(targetClassSummary)
      .map(([k, s]) => `Kelas ${k}: ${s.totalSoal} soal (${s.totalPoint} poin)`)
      .join(' | ');

    return NextResponse.json({
      success: true,
      message: `Butir soal (${sourceQ.type} - ${finalPoint} Poin) berhasil dikloning ke: ${cleanTargets.join(', ')}. Status sekarang -> ${summaryText}`,
      point: finalPoint,
      targetClasses: cleanTargets,
      summary: targetClassSummary,
    });
  } catch (err) {
    console.error('Duplicate bank question error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menduplikasi butir soal: ' + String(err) }, { status: 500 });
  }
}
