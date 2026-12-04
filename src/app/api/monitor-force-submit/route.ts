// POST: Paksa selesaikan ujian siswa (indikasi curang, satuan atau massal terpilih), hitung nilai, blok login ulang.

import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { calculateScore } from '@/lib/scoring';
import { parseAnswersJson } from '@/lib/exam-deadline';
import { Question } from '@/types';
import { encodeExamLog } from '@/lib/exam-log';
import { getCachedScoringQuestions } from '@/lib/exam-schedule-cache';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import { removeUserPresence } from '@/lib/presence';
import { fetchAllRows } from '@/lib/supabase-pagination';

type TargetForceRow = {
  response_id: string;
  user_id: string;
  exam_id: string;
  answers_json: unknown;
  status: string | null;
};

const UPDATE_BATCH_SIZE = 15;
const IN_CHUNK_SIZE = 200;
const LOG_CHUNK_SIZE = 100;

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      responseId?: string;
      userId?: string;
      examId?: string;
      bulk?: boolean;
      responseIds?: unknown;
    };

    const userID = String(body.userID || '').trim();
    const token = String(body.token || '').trim();
    const examId = String(body.examId || '').trim();
    const isBulk = Boolean(body.bulk);

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });

    if (!examId) {
      return NextResponse.json({ success: false, message: 'ID ujian wajib disertakan.' }, { status: 400 });
    }

    const questions = await getCachedScoringQuestions(examId);
    if (!questions) {
      return NextResponse.json({ success: false, message: 'Gagal memuat soal untuk penilaian.' });
    }

    if (!isBulk) {
      const responseId = String(body.responseId || '').trim();
      const userId = String(body.userId || '').trim();
      if (!responseId || !userId) {
        return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' });
      }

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

      const answers = parseAnswersJson(resp.answers_json);
      const { score } = calculateScore(questions as Question[], answers);

      const { error } = await supabaseAdmin.from('responses').update({
        status: 'Curang',
        submit_time: new Date().toISOString(),
        score,
      }).eq('response_id', responseId);
      if (error) throw error;

      const { error: userErr } = await supabaseAdmin
        .from('users')
        .update({ session_token: '' })
        .eq('user_id', userId);
      if (userErr) throw userErr;

      invalidateMonitorCache(examId);
      await removeUserPresence(userId);

      await supabaseAdmin.from('logs').insert({
        log_id: `LOG-FORCE-${Date.now()}-${randomUUID().slice(0, 8)}`,
        user_id: userId,
        exam_id: examId,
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
    }

    const requestedIds = Array.isArray(body.responseIds)
      ? Array.from(new Set(body.responseIds.map((id) => String(id || '').trim()).filter(Boolean)))
      : [];
    if (requestedIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal 1 siswa untuk dipaksa selesai.' }, { status: 400 });
    }

    const requestedSet = new Set(requestedIds);
    const { data: examResponses, error: listErr } = await fetchAllRows<TargetForceRow>((from, to) =>
      supabaseAdmin
        .from('responses')
        .select('response_id, user_id, exam_id, answers_json, status')
        .eq('exam_id', examId)
        .order('response_id', { ascending: true })
        .range(from, to)
    );
    if (listErr) throw listErr;

    const targets = (examResponses || []).filter((row) => {
      if (!requestedSet.has(String(row.response_id || '').trim())) return false;
      return String(row.status || '').trim().toLowerCase() === 'in progress';
    });

    if (targets.length === 0) {
      return NextResponse.json({
        success: true,
        forcedCount: 0,
        skippedCount: requestedIds.length,
        message: 'Tidak ada siswa berstatus In Progress pada pilihan tersebut.',
      });
    }

    const submitTimeIso = new Date().toISOString();
    const succeeded: Array<{ responseId: string; userId: string; score: number }> = [];
    let skippedCount = requestedIds.length - targets.length;
    let failedCount = 0;

    for (let i = 0; i < targets.length; i += UPDATE_BATCH_SIZE) {
      const batch = targets.slice(i, i + UPDATE_BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (row) => {
          const answers = parseAnswersJson(row.answers_json);
          const { score } = calculateScore(questions as Question[], answers);

          const { data: updated, error: updErr } = await supabaseAdmin
            .from('responses')
            .update({
              status: 'Curang',
              submit_time: submitTimeIso,
              score,
            })
            .eq('response_id', row.response_id)
            .eq('exam_id', examId)
            .not('status', 'in', '("Completed","completed","Selesai","selesai","Curang","curang")')
            .select('response_id, user_id')
            .maybeSingle();

          if (updErr) return { kind: 'failed' as const };
          if (!updated) return { kind: 'skipped' as const };
          return {
            kind: 'ok' as const,
            responseId: String(updated.response_id),
            userId: String(updated.user_id),
            score,
          };
        })
      );

      for (const r of batchResults) {
        if (r.kind === 'ok') succeeded.push(r);
        else if (r.kind === 'skipped') skippedCount += 1;
        else failedCount += 1;
      }
    }

    if (succeeded.length > 0) {
      const uniqueUserIds = Array.from(new Set(succeeded.map((s) => s.userId).filter(Boolean)));
      for (let i = 0; i < uniqueUserIds.length; i += IN_CHUNK_SIZE) {
        await supabaseAdmin
          .from('users')
          .update({ session_token: '' })
          .in('user_id', uniqueUserIds.slice(i, i + IN_CHUNK_SIZE));
      }

      invalidateMonitorCache(examId);
      await removeUserPresence(uniqueUserIds);

      try {
        const nowEpoch = Date.now();
        const logRows = succeeded.map((item, idx) => ({
          log_id: `LOG-FORCE-${nowEpoch}-${idx}-${randomUUID().slice(0, 6)}`,
          user_id: item.userId,
          exam_id: examId,
          violation_count: 0,
          details: encodeExamLog({
            eventType: 'MONITOR_FORCE_SUBMIT',
            source: 'monitor-admin',
            at: submitTimeIso,
            message: `Ujian dipaksa selesai massal (indikasi curang) oleh petugas (${userID}). Nilai auto-score: ${item.score}.`,
            meta: {
              adminUserID: userID,
              score: item.score,
              responseId: item.responseId,
              bulk: true,
            },
          }),
        }));

        for (let i = 0; i < logRows.length; i += LOG_CHUNK_SIZE) {
          await supabaseAdmin.from('logs').insert(logRows.slice(i, i + LOG_CHUNK_SIZE));
        }
      } catch { /* non-fatal */ }
    }

    return NextResponse.json({
      success: succeeded.length > 0 || failedCount === 0,
      forcedCount: succeeded.length,
      skippedCount,
      failedCount,
      message:
        `Berhasil memaksa selesai ${succeeded.length} siswa sebagai Curang` +
        (skippedCount > 0 ? ` (${skippedCount} dilewati)` : '') +
        (failedCount > 0 ? ` (${failedCount} gagal)` : '') +
        '.',
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal: ' + String(err) });
  }
}
