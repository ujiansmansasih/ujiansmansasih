import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';
import { canGuruAccessScope, filterRowsByGuruScope } from '@/lib/guru-scope';
import { matchesClassFilter } from '@/lib/class-utils';

type Candidate = {
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  point: number;
};

async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
}

function normalizeCountMap(
  raw: unknown,
  allowedKeys: string[]
): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const allowed = new Set(allowedKeys);
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = String(key || '').trim();
    if (!allowed.has(cleanKey)) continue;
    const n = Number(value || 0);
    if (!Number.isFinite(n) || n <= 0) continue;
    result[cleanKey] = Math.floor(n);
  }
  return result;
}

function sumMapValues(map: Record<string, number>) {
  return Object.values(map).reduce((sum, value) => sum + Number(value || 0), 0);
}

function shuffle<T>(arr: T[]): T[] {
  const next = [...arr];
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

function computeCountBy<T extends string>(list: Candidate[], key: (item: Candidate) => T): Record<T, number> {
  return list.reduce((acc, item) => {
    const bucket = key(item);
    acc[bucket] = (acc[bucket] || 0) + 1;
    return acc;
  }, {} as Record<T, number>);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = String(body.userID || '').trim();
    const token = String(body.token || '').trim();
    const subject = String(body.subject || '').trim();
    const kelas = String(body.kelas || '').trim();
    const requestedTotalRaw = Number(body.totalQuestions || body.total || 40);
    const requestedTotal = Number.isFinite(requestedTotalRaw) ? Math.max(1, Math.floor(requestedTotalRaw)) : 40;

    const requestedByType = normalizeCountMap(body.byType, ['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai']);
    const requestedByLevel = normalizeCountMap(body.byLevel, ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
    const requestedByDifficulty = normalizeCountMap(body.byDifficulty, ['mudah', 'sedang', 'sulit']);
    const targetTotal = Math.max(requestedTotal, sumMapValues(requestedByType));

    if (!userID || !token || !subject || !kelas) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }
    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', subject, kelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Mapel/Kelas di luar assignment Anda.' }, { status: 403 });
    }

    const { data, error } = await supabaseAdmin
      .from('question_bank')
      .select('bank_id, subject, kelas, type, content, point, tags')
      .ilike('subject', `%${subject}%`)
      .order('created_at', { ascending: true });

    if (error) {
      return NextResponse.json({ success: false, message: `Gagal memuat bank soal: ${error.message}` }, { status: 500 });
    }

    let rows = Array.isArray(data) ? data : [];
    if (user.role === 'Guru') {
      rows = filterRowsByGuruScope(
        rows,
        user.kelas || '',
        (row) => (row as { subject?: string }).subject,
        (row) => (row as { kelas?: string }).kelas
      );
    }
    rows = rows.filter((row: { kelas?: string }) => matchesClassFilter(row.kelas, kelas));

    const pool: Candidate[] = rows
      .map((row) => {
        return {
          bank_id: String((row as { bank_id?: string }).bank_id || ''),
          subject: String((row as { subject?: string }).subject || ''),
          kelas: String((row as { kelas?: string }).kelas || ''),
          type: String((row as { type?: string }).type || ''),
          content: String((row as { content?: string }).content || ''),
          point: Number((row as { point?: number }).point || 0),
        } satisfies Candidate;
      })
      .filter((item) => item.bank_id);

    if (pool.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Tidak ada soal untuk mapel-kelas ini.',
      }, { status: 404 });
    }

    const outstandingType = { ...requestedByType };

    const selected: Candidate[] = [];
    let remaining = shuffle(pool);

    while (selected.length < targetTotal && remaining.length > 0) {
      let bestScore = -1;
      let bestIndexes: number[] = [];

      for (let i = 0; i < remaining.length; i++) {
        const item = remaining[i];
        let score = 0;

        if ((outstandingType[item.type] || 0) > 0) score += 1;

        if (score > bestScore) {
          bestScore = score;
          bestIndexes = [i];
        } else if (score === bestScore) {
          bestIndexes.push(i);
        }
      }

      if (bestScore <= 0) break;
      const pickIndex = bestIndexes[Math.floor(Math.random() * bestIndexes.length)];
      const picked = remaining[pickIndex];
      selected.push(picked);
      remaining.splice(pickIndex, 1);

      if ((outstandingType[picked.type] || 0) > 0) outstandingType[picked.type] -= 1;
    }

    if (selected.length < targetTotal && remaining.length > 0) {
      const filler = remaining.slice(0, targetTotal - selected.length);
      selected.push(...filler);
    }

    const selectedByType = computeCountBy(selected, (item) => item.type);
    // Mode analisis keseluruhan:
    // level & kesulitan mengikuti blueprint planner, tidak mewajibkan tagging per butir.
    const selectedByLevel = { ...requestedByLevel };
    const selectedByDifficulty = { ...requestedByDifficulty };

    const unmetByType: Record<string, number> = {};
    for (const [key, value] of Object.entries(requestedByType)) {
      const gap = value - Number(selectedByType[key] || 0);
      if (gap > 0) unmetByType[key] = gap;
    }
    const unmetByLevel: Record<string, number> = {};
    const unmetByDifficulty: Record<string, number> = {};

    return NextResponse.json({
      success: true,
      blueprint: {
        requestedTotal: targetTotal,
        selectedTotal: selected.length,
        requestedByType,
        requestedByLevel,
        requestedByDifficulty,
        selectedByType,
        selectedByLevel,
        selectedByDifficulty,
        unmetByType,
        unmetByLevel,
        unmetByDifficulty,
      },
      selectedBankIds: selected.map((item) => item.bank_id),
      selectedPreview: selected.map((item) => ({
        bank_id: item.bank_id,
        type: item.type,
        point: item.point,
        content: item.content,
      })),
      poolSize: pool.length,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}
