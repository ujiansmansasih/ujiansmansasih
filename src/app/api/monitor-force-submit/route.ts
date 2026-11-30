// POST: Paksa selesaikan ujian siswa (indikasi curang), hitung nilai, blok login ulang.

import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { calculateScore } from '@/lib/scoring';
import { Question } from '@/types';
import { encodeExamLog } from '@/lib/exam-log';
import { getCachedScoringQuestions } from '@/lib/exam-schedule-cache';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { removeUserPresence } from '@/lib/presence';

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

export async function POST(request: NextRequest) {
  try {
    const { userID, token, responseId, userId, examId } = await request.json();

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    if (!responseId || !userId || !examId) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' });
    }

    // Ambil response siswa
    const { data: resp, error: respErr } = await supabaseAdmin
      .from('responses')
      .select('response_id, user_id, exam_id, answers_json')
      .eq('response_id', responseId)
      .maybeSingle();
    if (respErr || !resp) {
      return NextResponse.json({ success: false, message: 'Response tidak ditemukan.' });
    }
    if (resp.user_id !== userId || resp.exam_id !== examId) {
      return NextResponse.json({ success: false, message: 'Data response tidak sesuai dengan siswa/ujian.' });
    }

    // Ambil soal ujian dari cache scoring untuk hitung nilai tanpa menarik konten HTML besar
    const questions = await getCachedScoringQuestions(String(examId));
    if (!questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat soal untuk penilaian.' });
    }

    let answers: Record<string, unknown> = {};
    try {
      if (resp.answers_json && typeof resp.answers_json === 'object') {
        answers = resp.answers_json as Record<string, unknown>;
      } else if (typeof resp.answers_json === 'string' && resp.answers_json.trim()) {
        answers = JSON.parse(resp.answers_json) as Record<string, unknown>;
      }
    } catch {
      answers = {};
    }

    // Gunakan scoring engine yang sama dengan submit normal agar konsisten lintas tipe soal.
    const { score } = calculateScore(questions as Question[], answers);

    // Update status -> Curang (akses login ujian diblokir sampai response dihapus admin)
    const { error } = await supabaseAdmin.from('responses').update({
      status: 'Curang',
      submit_time: new Date().toISOString(),
      score,
    }).eq('response_id', responseId);
    if (error) throw error;

    // Putus sesi aktif siswa agar perangkat langsung logout otomatis.
    const { error: userErr } = await supabaseAdmin
      .from('users')
      .update({ session_token: '' })
      .eq('user_id', userId);
    if (userErr) throw userErr;

    invalidateMonitorCache(String(examId));
    await removeUserPresence(String(userId));

    // Catat log
    await supabaseAdmin.from('logs').insert({
      log_id:          `LOG-FORCE-${Date.now()}-${randomUUID().slice(0, 8)}`,
      user_id:         userId,
      exam_id:         examId,
      violation_count: 0,
      details: encodeExamLog({
        eventType: 'MONITOR_FORCE_SUBMIT',
        source: 'monitor-admin',
        message: `Ujian dipaksa selesai (indikasi curang) oleh petugas (${userID}). Nilai auto-score: ${score}. Login ulang diblokir sampai response dihapus.`,
        meta: {
          adminUserID: userID,
          score,
          responseId,
        },
      }),
    });

    return NextResponse.json({
      success: true,
      score,
      message: `Ujian dipaksa selesai sebagai Curang. Nilai auto-score: ${score}. Siswa logout otomatis dan login ulang diblokir sampai data rekap dihapus.`,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal: ' + String(err) });
  }
}
