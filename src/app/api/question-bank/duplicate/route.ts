// src/app/api/question-bank/duplicate/route.ts
// Duplikasi / Kloning Butir Soal di Bank Soal ke Kelas Lain

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';

export const dynamic = 'force-dynamic';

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

    // 1. Ambil data soal sumber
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
    const finalPoint = isEssay ? 0 : (sourceQ.point || 1);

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

    for (const tKelas of cleanTargets) {
      // Cari apakah soal dengan konten yang sama sudah ada di kelas tujuan
      let existingTargetId: string | null = null;
      if (replaceExisting !== false) {
        const { data: existingRows } = await supabaseAdmin
          .from('question_bank')
          .select('bank_id')
          .eq('subject', finalSubject)
          .eq('kelas', tKelas)
          .eq('content', sourceQ.content)
          .limit(1);

        if (existingRows && existingRows.length > 0) {
          existingTargetId = existingRows[0].bank_id;
        }
      }

      if (existingTargetId) {
        // Update / gantikan soal lama di kelas tujuan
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
            jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
          })
          .eq('bank_id', existingTargetId);

        if (updateError) {
          throw updateError;
        }
        replacedCount++;
      } else {
        // Insert soal baru di kelas tujuan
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
          jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
          created_by: user.user_id || 'Guru',
        });

        if (insertError) {
          throw insertError;
        }
        insertedCount++;
      }
    }

    const summaryParts: string[] = [];
    if (replacedCount > 0) summaryParts.push(`${replacedCount} soal diperbarui/digantikan`);
    if (insertedCount > 0) summaryParts.push(`${insertedCount} soal baru ditambahkan`);

    return NextResponse.json({
      success: true,
      message: `Butir soal berhasil dikloning ke kelas ${cleanTargets.join(', ')} (${summaryParts.join(', ') || 'selesai'}).`,
      targetClasses: cleanTargets,
    });
  } catch (err) {
    console.error('Duplicate bank question error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menduplikasi butir soal: ' + String(err) }, { status: 500 });
  }
}
