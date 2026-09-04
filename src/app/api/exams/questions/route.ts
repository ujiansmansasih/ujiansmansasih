// src/app/api/exams/questions/route.ts
// GET soal ujian untuk siswa (tanpa kunci jawaban)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { computeHardDeadline, finalizeResponseWithScoring, parseAnswersJson } from '@/lib/exam-deadline';
import { checkRateLimit, userExamRateLimitKey } from '@/lib/rate-limit';
import { getClientIp, isIpAllowed } from '@/lib/ip-check';

type AuditDistribution = {
  type: 'AUDIT_DISTRIBUSI_SOAL_V1';
  random_mode: 'full' | 'off';
  question_seed: number;
  total_questions: number;
  question_order: string[];
  option_order_by_question: Record<string, number[]>;
  created_at: string;
};

function makeSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let t = seed || 1;
  return function rand() {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const rand = mulberry32(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normalizeForMatch(value: unknown): string {
  return JSON.stringify(value ?? '');
}

function buildIndexOrder(original: unknown[], shuffled: unknown[]): number[] | null {
  if (original.length !== shuffled.length) return null;
  const used = new Array(original.length).fill(false);
  const order: number[] = [];

  for (const item of shuffled) {
    const key = normalizeForMatch(item);
    let found = -1;
    for (let i = 0; i < original.length; i++) {
      if (used[i]) continue;
      if (normalizeForMatch(original[i]) === key) {
        found = i;
        break;
      }
    }
    if (found === -1) return null;
    used[found] = true;
    order.push(found);
  }
  return order;
}

function applyIndexOrder(options: unknown[], order: number[]): unknown[] | null {
  if (options.length !== order.length) return null;
  const seen = new Set<number>();
  for (const idx of order) {
    if (!Number.isInteger(idx)) return null;
    if (idx < 0 || idx >= options.length) return null;
    if (seen.has(idx)) return null;
    seen.add(idx);
  }
  return order.map((idx) => options[idx]);
}

function parseAuditDistribution(raw: unknown): AuditDistribution | null {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return null;
    const payload = parsed as Partial<AuditDistribution>;
    if (payload.type !== 'AUDIT_DISTRIBUSI_SOAL_V1') return null;
    if (!Array.isArray(payload.question_order)) return null;
    if (!payload.option_order_by_question || typeof payload.option_order_by_question !== 'object') return null;
    return payload as AuditDistribution;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const examID = searchParams.get('examID');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!examID || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const rate = checkRateLimit(userExamRateLimitKey(userID, examID), {
    prefix: 'exam-questions',
    windowMs: 60000,
    max: 6,
  });
  if (!rate.allowed) {
    return NextResponse.json({
      error: 'Terlalu sering memuat soal. Tunggu beberapa saat lalu coba lagi.',
      retryAfterSeconds: rate.retryAfterSeconds,
    }, {
      status: 429,
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
    });
  }

  // Validasi sesi
  const user = await verifySessionUser(userID, token);
  if (!user) {
    return NextResponse.json({ error: 'Sesi habis. Login di perangkat lain terdeteksi.' });
  }

  // Cek konfigurasi enterprise: pembatasan IP jaringan sekolah
  const { data: configRows } = await supabaseAdmin
    .from('config')
    .select('key, value')
    .in('key', ['exam_ip_restriction_enabled', 'exam_allowed_ips', 'exam_watermark_enabled']);

  const cfgMap: Record<string, string> = {};
  (configRows || []).forEach(r => { cfgMap[r.key] = r.value; });

  if (cfgMap.exam_ip_restriction_enabled === 'true' && cfgMap.exam_allowed_ips?.trim()) {
    const clientIp = getClientIp(request);
    if (!isIpAllowed(clientIp, cfgMap.exam_allowed_ips)) {
      return NextResponse.json({
        error: `Akses ujian ditolak: Perangkat Anda terhubung di luar jaringan resmi sekolah yang diizinkan (IP: ${clientIp}). Hubungi pengawas/proktor.`,
      });
    }
  }

  // Ambil metadata ujian untuk validasi hard deadline + shuffle config
  const { data: exam } = await supabaseAdmin
    .from('exams')
    .select('shuffle_config, duration, end_date, status')
    .eq('exam_id', examID)
    .maybeSingle();

  if (!exam) {
    return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
  }

  // Ambil response siswa (start_time dari server jadi sumber kebenaran waktu ujian)
  let { data: existing } = await supabaseAdmin
    .from('responses')
    .select('response_id, answers_json, status, start_time')
    .eq('user_id', userID)
    .eq('exam_id', examID)
    .maybeSingle();

  // Inisialisasi response saat pertama kali soal dibuka agar timer server terkunci.
  if (!existing) {
    const startIso = new Date().toISOString();
    const responseID = `RSP-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    await supabaseAdmin.from('responses').insert({
      response_id: responseID,
      user_id: userID,
      exam_id: examID,
      answers_json: {},
      score: 0,
      start_time: startIso,
      status: 'In Progress',
    });

    const { data: reloaded } = await supabaseAdmin
      .from('responses')
      .select('response_id, answers_json, status, start_time')
      .eq('user_id', userID)
      .eq('exam_id', examID)
      .maybeSingle();
    existing = reloaded || null;
  }

  if (!existing) {
    return NextResponse.json({ error: 'Gagal memulai sesi ujian.' }, { status: 500 });
  }

  const st = String(existing.status || '').toLowerCase();
  if (st === 'completed') return NextResponse.json({ error: 'Anda sudah menyelesaikan ujian ini.' });
  if (st === 'curang') return NextResponse.json({ error: 'AKSES DITOLAK: Anda telah didiskualifikasi dari ujian ini.' });

  // Hard deadline server: min(start_time + durasi, end_date ujian)
  const deadlineInfo = computeHardDeadline(existing.start_time, exam.duration, exam.end_date);
  if (deadlineInfo.expired) {
    try {
      const safeAnswers = parseAnswersJson(existing.answers_json);
      await finalizeResponseWithScoring({
        responseId: existing.response_id,
        examID,
        answers: safeAnswers,
        status: 'Completed',
      });
    } catch {
      // Jika finalisasi gagal, tetap blok akses soal karena waktunya habis.
    }
    return NextResponse.json({
      error: 'Waktu ujian telah habis. Jawaban yang tersimpan dikumpulkan otomatis.',
    });
  }

  const savedAnswers = parseAnswersJson(existing.answers_json);

  // Ambil soal (TANPA correct_answer)
  const { data: rawQuestions, error } = await supabaseAdmin
    .from('questions')
    .select('question_id, exam_id, type, content, image_url, options, is_required, point')
    .eq('exam_id', examID);

  if (error || !rawQuestions) {
    return NextResponse.json({ error: 'Gagal memuat soal.' }, { status: 500 });
  }

  const shuffleCfg = exam?.shuffle_config || { PG: true, PG_KOMPLEKS: true, BS: true, JODOH: true, Esai: true };

  // Kelompokkan berdasarkan tipe
  const groups: Record<string, typeof rawQuestions> = {
    PG: [], PG_KOMPLEKS: [], BS: [], JODOH: [], Esai: []
  };

  for (const q of rawQuestions) {
    const t = String(q.type).trim();
    if (groups[t]) groups[t].push(q);
  }

  // Gabung semua soal dulu
  const allQuestions = [
    ...groups.PG,
    ...groups.PG_KOMPLEKS,
    ...groups.BS,
    ...groups.JODOH,
    ...groups.Esai,
  ];

  // Cek apakah ada minimal 1 tipe yang diaktifkan shuffle
  const anyShuffleOn = Object.values(shuffleCfg as Record<string, boolean>).some(v => v);

  // Kandidat distribusi soal untuk siswa (acak penuh jika aktif)
  let generatedQuestions = allQuestions;
  const generatedOptionOrderByQuestion: Record<string, number[]> = {};
  let questionSeed = makeSeed(`${examID}:${userID}:questions`);
  if (anyShuffleOn) {
    generatedQuestions = seededShuffle([...allQuestions], questionSeed).map((q) => {
      if ((q.type === 'PG' || q.type === 'PG_KOMPLEKS') && Array.isArray(q.options)) {
        const originalOptions = [...(q.options as unknown[])];
        const optionSeed = makeSeed(`${examID}:${userID}:${q.question_id}:options`);
        const shuffledOptions = seededShuffle([...originalOptions], optionSeed);
        const idxOrder = buildIndexOrder(originalOptions, shuffledOptions);
        if (idxOrder) {
          generatedOptionOrderByQuestion[q.question_id] = idxOrder;
        }
        return {
          ...q,
          options: shuffledOptions,
        };
      }
      return q;
    });
  } else {
    questionSeed = makeSeed(`${examID}:${userID}:questions:off`);
  }

  // Lock distribusi: simpan snapshot pertama ke logs, lalu gunakan snapshot itu untuk request berikutnya.
  const auditLogId = `LOG-AUDIT-DIST-${examID}-${userID}`;
  let finalQuestions = generatedQuestions;

  try {
    const { data: existingAudit } = await supabaseAdmin
      .from('logs')
      .select('details')
      .eq('log_id', auditLogId)
      .maybeSingle();

    const locked = parseAuditDistribution(existingAudit?.details);
    if (locked) {
      const mapById = new Map<string, typeof generatedQuestions[number]>(
        generatedQuestions.map((q) => [q.question_id, q])
      );

      const ordered: typeof generatedQuestions = [];
      for (const qid of locked.question_order) {
        const item = mapById.get(qid);
        if (item) {
          ordered.push(item);
          mapById.delete(qid);
        }
      }
      for (const item of mapById.values()) ordered.push(item);

      finalQuestions = ordered.map((q) => {
        if ((q.type !== 'PG' && q.type !== 'PG_KOMPLEKS') || !Array.isArray(q.options)) return q;
        const lockedOrder = locked.option_order_by_question[q.question_id];
        if (!Array.isArray(lockedOrder)) return q;
        const reordered = applyIndexOrder([...(q.options as unknown[])], lockedOrder);
        if (!reordered) return q;
        return { ...q, options: reordered };
      });
    } else {
      const snapshot: AuditDistribution = {
        type: 'AUDIT_DISTRIBUSI_SOAL_V1',
        random_mode: anyShuffleOn ? 'full' : 'off',
        question_seed: questionSeed,
        total_questions: generatedQuestions.length,
        question_order: generatedQuestions.map((q) => q.question_id),
        option_order_by_question: generatedOptionOrderByQuestion,
        created_at: new Date().toISOString(),
      };

      await supabaseAdmin.from('logs').upsert({
        log_id: auditLogId,
        user_id: userID,
        exam_id: examID,
        violation_count: 0,
        details: JSON.stringify(snapshot),
      }, { onConflict: 'log_id' });

      finalQuestions = generatedQuestions;
    }
  } catch (auditErr) {
    // Jika audit gagal tersimpan, ujian tetap harus berjalan.
    console.warn('[exam/questions] audit distribusi gagal:', auditErr);
    finalQuestions = generatedQuestions;
  }

  return NextResponse.json({
    questions: finalQuestions,
    savedAnswers,
    remainingSeconds: deadlineInfo.remainingSeconds,
    watermarkEnabled: cfgMap.exam_watermark_enabled !== 'false',
  });
}
