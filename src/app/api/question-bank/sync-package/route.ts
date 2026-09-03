// src/app/api/question-bank/sync-package/route.ts
// Sinkronisasi Paket Soal & Poin Antar Kelas Sejenjang secara Lengkap & Otomatis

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
      .select('*')
      .eq('subject', subject)
      .eq('kelas', sourceKelas)
      .order('created_at', { ascending: true });

    if (sourceErr || !sourceQuestions || sourceQuestions.length === 0) {
      return NextResponse.json({
        success: false,
        message: `Tidak ditemukan butir soal untuk mata pelajaran ${subject} di kelas acuan ${sourceKelas}.`,
      }, { status: 404 });
    }

    const activeJenisUjian = await getActiveJenisUjian();
    const cleanTargets = Array.from(
      new Set(targetClasses.map((k: unknown) => String(k || '').trim()).filter((k) => k && k !== sourceKelas))
    );

    if (cleanTargets.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal satu kelas tujuan yang berbeda dari kelas acuan.' }, { status: 400 });
    }

    const report: Record<string, { totalSoal: number; totalPoint: number; inserted: number; updated: number }> = {};

    for (const tKelas of cleanTargets) {
      // Ambil seluruh soal saat ini di kelas target
      const { data: targetQuestions } = await supabaseAdmin
        .from('question_bank')
        .select('*')
        .eq('subject', subject)
        .eq('kelas', tKelas);

      const existingMap = new Map<string, typeof sourceQuestions[0]>();
      for (const tq of targetQuestions || []) {
        existingMap.set(cleanContent(tq.content), tq);
      }

      let inserted = 0;
      let updated = 0;

      for (const sq of sourceQuestions) {
        const isEssay = sq.type === 'Esai';
        const finalPoint = isEssay ? 0 : Number(sq.point !== undefined && sq.point !== null ? sq.point : 1);
        const sqClean = cleanContent(sq.content);
        const matched = existingMap.get(sqClean);

        if (matched) {
          // Update data & pastikan poin sama persis
          await supabaseAdmin
            .from('question_bank')
            .update({
              type: sq.type,
              content: sq.content,
              image_url: sq.image_url || '',
              options: sq.options || [],
              correct_answer: sq.correct_answer || '',
              is_required: sq.is_required !== false,
              point: finalPoint,
              tags: sq.tags || [],
              question_level: sq.question_level || '-',
              question_difficulty: sq.question_difficulty || '-',
              jenis_ujian: sq.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
            })
            .eq('bank_id', matched.bank_id);
          updated++;
        } else {
          // Insert butir soal baru
          const newBankId = `BNK-${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          await supabaseAdmin.from('question_bank').insert({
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
            question_level: sq.question_level || '-',
            question_difficulty: sq.question_difficulty || '-',
            jenis_ujian: sq.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
            created_by: user.user_id || 'Guru',
          });
          inserted++;
        }
      }

      // Hitung total akhir di kelas target
      const { data: finalTargetQuestions } = await supabaseAdmin
        .from('question_bank')
        .select('type, point')
        .eq('subject', subject)
        .eq('kelas', tKelas);

      const finalTotalP = (finalTargetQuestions || []).reduce(
        (sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)),
        0
      );

      report[tKelas] = {
        totalSoal: (finalTargetQuestions || []).length,
        totalPoint: finalTotalP,
        inserted,
        updated,
      };
    }

    const sourceTotalP = sourceQuestions.reduce(
      (sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)),
      0
    );

    const reportText = Object.entries(report)
      .map(([cls, r]) => `Kelas ${cls}: ${r.totalSoal} soal (${r.totalPoint} poin) [${r.inserted} baru, ${r.updated} disinkronkan]`)
      .join(' | ');

    return NextResponse.json({
      success: true,
      message: `Paket soal ${subject} berhasil disinkronkan dari acuan Kelas ${sourceKelas} (${sourceQuestions.length} soal, ${sourceTotalP} poin) ke kelas: ${cleanTargets.join(', ')}. Hasil: ${reportText}`,
      report,
    });
  } catch (err) {
    console.error('Sync package error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menyinkronkan paket soal: ' + String(err) }, { status: 500 });
  }
}
