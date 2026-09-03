// src/app/api/question-bank/duplicate/route.ts
// Duplikasi / Kloning Butir Soal di Bank Soal

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, sourceBankId, targetKelas, targetSubject } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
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
    const finalKelas = targetKelas !== undefined ? targetKelas : sourceQ.kelas;

    const newBankId = `BNK-${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const activeJenisUjian = await getActiveJenisUjian();

    // 2. Insert duplikat soal baru
    const { error: insertError } = await supabaseAdmin.from('question_bank').insert({
      bank_id: newBankId,
      subject: finalSubject,
      kelas: finalKelas,
      type: sourceQ.type,
      content: sourceQ.content,
      image: sourceQ.image || '',
      options: sourceQ.options || [],
      correct: sourceQ.correct || '',
      is_required: sourceQ.is_required !== false,
      point: sourceQ.point || 1,
      tags: sourceQ.tags || [],
      jenis_ujian: sourceQ.jenis_ujian || activeJenisUjian || DEFAULT_JENIS_UJIAN,
      created_by: user.user_id || 'Guru',
    });

    if (insertError) {
      throw insertError;
    }

    return NextResponse.json({
      success: true,
      message: 'Butir soal berhasil diduplikasi ke Bank Soal.',
      newBankId,
    });
  } catch (err) {
    console.error('Duplicate bank question error:', err);
    return NextResponse.json({ success: false, message: 'Gagal menduplikasi butir soal: ' + String(err) }, { status: 500 });
  }
}
