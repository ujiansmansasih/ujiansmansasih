// src/app/api/question-bank/sync-package/route.ts
// Sinkronisasi Paket Soal & Poin Antar Kelas Sejenjang secara Lengkap & Otomatis

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { syncBankQuestionsToKisiKisi } from '@/lib/kisi-sync';
import { expandClassQueryAliases, normalizeClassToken } from '@/lib/class-utils';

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
    const { userID, token, subject, sourceKelas, targetClasses } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' }, { status: 403 });
    }

    if (!subject || !sourceKelas || !Array.isArray(targetClasses) || targetClasses.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Parameter tidak lengkap: subject, sourceKelas, dan targetClasses wajib disertakan.',
      }, { status: 400 });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', subject, sourceKelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Mata pelajaran ini di luar wilayah tugas Anda.' }, { status: 403 });
    }

    // 1. Ambil seluruh butir soal dari kelas sumber (acuan referensi)
    const { data: sourceQuestions, error: sourceErr } = await supabaseAdmin
      .from('question_bank')
      .select('bank_id, subject, kelas, type, content, image_url, options, correct_answer, is_required, point, jenis_ujian, tags, created_at')
      .eq('subject', subject)
      .in('kelas', expandClassQueryAliases(sourceKelas))
      .order('created_at', { ascending: true });

    if (sourceErr || !sourceQuestions || sourceQuestions.length === 0) {
      return NextResponse.json({
        success: false,
        message: `Tidak ditemukan butir soal untuk mata pelajaran ${subject} di kelas acuan ${sourceKelas}.`,
      }, { status: 404 });
    }

    const activeJenisUjian = await getActiveJenisUjian();
    const sourceCanonical = normalizeClassToken(sourceKelas);
    const cleanTargets = Array.from(
      new Set(
        targetClasses
          .map((k: unknown) => String(k || '').trim())
          .filter((k) => k && normalizeClassToken(k) !== sourceCanonical)
      )
    );

    if (cleanTargets.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal satu kelas tujuan yang berbeda dari kelas acuan.' }, { status: 400 });
    }

    const report: Record<string, { totalSoal: number; totalPoint: number; inserted: number; updated: number }> = {};

    for (const tKelas of cleanTargets) {
      // 1. Hapus seluruh butir soal lama di kelas target untuk mapel ini
      // Ini mencegah duplikasi dan butir soal usang/tertumpuk saat ada soal yang diedit/diubah
      const { error: deleteErr } = await supabaseAdmin
        .from('question_bank')
        .delete()
        .eq('subject', subject)
        .in('kelas', expandClassQueryAliases(tKelas));

      if (deleteErr) {
        throw new Error(`Gagal membersihkan soal lama di kelas ${tKelas}: ${deleteErr.message}`);
      }

      // 2. Salin seluruh butir soal dari kelas acuan ke kelas target
      const nowTimestamp = Date.now();
      const rowsToInsert = sourceQuestions.map((sq, idx) => {
        const isEssay = sq.type === 'Esai';
        const finalPoint = isEssay ? 0 : Number(sq.point !== undefined && sq.point !== null ? sq.point : 1);
        const newBankId = `BNK-${nowTimestamp}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
        return {
          bank_id: newBankId,
          subject,
          kelas: tKelas,
          type: sq.type,
          content: sq.content,
          image_url: sq.image_url || '',
          options: sq.options || [],
          correct_answer: sq.correct_answer || '',
          is_required: sq.is_required !== false,
          point: finalPoint,
          tags: sq.tags || [],
          jenis_ujian: sq.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
          created_by: user.user_id || 'Guru',
        };
      });

      if (rowsToInsert.length > 0) {
        const { error: insertErr } = await supabaseAdmin.from('question_bank').insert(rowsToInsert);
        if (insertErr) {
          throw new Error(`Gagal menyalin soal ke kelas ${tKelas}: ${insertErr.message}`);
        }
      }

      const targetTotalP = rowsToInsert.reduce(
        (sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)),
        0
      );

      report[tKelas] = {
        totalSoal: rowsToInsert.length,
        totalPoint: targetTotalP,
        inserted: rowsToInsert.length,
        updated: 0,
      };
    }

    const sourceTotalP = sourceQuestions.reduce(
      (sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)),
      0
    );

    const reportText = Object.entries(report)
      .map(([cls, r]) => `Kelas ${cls}: ${r.totalSoal} soal (${r.totalPoint} poin)`)
      .join(' | ');

    await syncBankQuestionsToKisiKisi({
      subject,
      jenisUjian: activeJenisUjian,
      fallbackUserId: user.user_id,
    });

    return NextResponse.json({
      success: true,
      message: `Paket soal ${subject} berhasil disinkronkan dari acuan Kelas ${sourceKelas} (${sourceQuestions.length} soal, ${sourceTotalP} poin) ke kelas: ${cleanTargets.join(', ')}. Setiap kelas target kini memiliki ${sourceQuestions.length} butir soal persis sama. [${reportText}]`,
      report,
    });
  } catch (err) {
    console.error('Sync package error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menyinkronkan paket soal: ' + String(err) }, { status: 500 });
  }
}
