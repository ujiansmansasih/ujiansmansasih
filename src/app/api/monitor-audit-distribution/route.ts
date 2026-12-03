// src/app/api/monitor-audit-distribution/route.ts
// GET: Audit distribusi soal per siswa untuk ujian tertentu

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { formatClassCsvDisplay, matchesClassFilter } from '@/lib/class-utils';

type StudentStatus = 'In Progress' | 'Completed' | 'Curang' | 'Belum Mulai';

type AuditDistributionPayload = {
  type: 'AUDIT_DISTRIBUSI_SOAL_V1';
  random_mode: 'full' | 'off';
  question_seed: number;
  total_questions: number;
  question_order: string[];
  option_order_by_question: Record<string, number[]>;
  created_at?: string;
};

type AuditLogRow = {
  user_id: string;
  details: string;
  created_at: string;
};

type ResponseRow = {
  user_id: string;
  status: StudentStatus | string;
  start_time: string | null;
};

type StudentRow = {
  user_id: string;
  nama: string;
  kelas: string;
};

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

function parseAuditPayload(raw: unknown): AuditDistributionPayload | null {
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return null;
    const payload = parsed as Partial<AuditDistributionPayload>;

    if (payload.type !== 'AUDIT_DISTRIBUSI_SOAL_V1') return null;
    if (!Array.isArray(payload.question_order)) return null;
    if (!payload.option_order_by_question || typeof payload.option_order_by_question !== 'object') return null;
    if (!Number.isFinite(Number(payload.total_questions))) return null;
    if (!Number.isFinite(Number(payload.question_seed))) return null;
    if (payload.random_mode !== 'full' && payload.random_mode !== 'off') return null;

    const optionOrder: Record<string, number[]> = {};
    for (const [qid, value] of Object.entries(payload.option_order_by_question)) {
      if (!Array.isArray(value)) continue;
      const normalized = value
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v >= 0);
      optionOrder[qid] = normalized;
    }

    return {
      type: 'AUDIT_DISTRIBUSI_SOAL_V1',
      random_mode: payload.random_mode,
      question_seed: Number(payload.question_seed),
      total_questions: Number(payload.total_questions),
      question_order: payload.question_order.map((q) => String(q)),
      option_order_by_question: optionOrder,
      created_at: payload.created_at ? String(payload.created_at) : undefined,
    };
  } catch {
    return null;
  }
}

function statusWeight(status: StudentStatus) {
  if (status === 'In Progress') return 0;
  if (status === 'Belum Mulai') return 1;
  if (status === 'Completed') return 2;
  if (status === 'Curang') return 3;
  return 4;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = String(searchParams.get('userID') || '').trim();
    const token = String(searchParams.get('token') || '').trim();
    const examId = String(searchParams.get('examId') || '').trim();

    if (!userID || !token || !examId) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const allowed = await verifyAdmin(userID, token);
    if (!allowed) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    const { data: exam } = await supabaseAdmin
      .from('exams')
      .select('exam_id, kelas')
      .eq('exam_id', examId)
      .maybeSingle();

    if (!exam) {
      return NextResponse.json({ success: false, message: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    const [studentsRes, responsesRes, logsRes] = await Promise.all([
      fetchAllRows<StudentRow>((from, to) =>
        supabaseAdmin
          .from('users')
          .select('user_id, nama, kelas')
          .eq('role', 'Siswa')
          .eq('is_active', true)
          .order('user_id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<ResponseRow>((from, to) =>
        supabaseAdmin
          .from('responses')
          .select('user_id, status, start_time')
          .eq('exam_id', examId)
          .order('response_id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<AuditLogRow>((from, to) =>
        supabaseAdmin
          .from('logs')
          .select('user_id, details, created_at')
          .eq('exam_id', examId)
          .like('log_id', `LOG-AUDIT-DIST-${examId}-%`)
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
    ]);

    if (logsRes.error) {
      const msg = (logsRes.error as { message?: string })?.message || String(logsRes.error);
      return NextResponse.json({ success: false, message: `Gagal memuat audit: ${msg}` }, { status: 500 });
    }

    const students = studentsRes.data.filter((s) => matchesClassFilter(s.kelas, exam.kelas));
    const responses = responsesRes.data;
    const logs = logsRes.data;

    const responseByUser = new Map<string, ResponseRow>();
    for (const row of (responses || []) as ResponseRow[]) {
      responseByUser.set(row.user_id, row);
    }

    const latestAuditByUser = new Map<string, {
      payload: AuditDistributionPayload;
      snapshotTime: string;
    }>();

    for (const row of (logs || []) as AuditLogRow[]) {
      const payload = parseAuditPayload(row.details);
      if (!payload) continue;

      const snapshotTime = String(payload.created_at || row.created_at || '');
      const existing = latestAuditByUser.get(row.user_id);
      if (!existing) {
        latestAuditByUser.set(row.user_id, { payload, snapshotTime });
        continue;
      }

      const prevMs = new Date(existing.snapshotTime).getTime();
      const nextMs = new Date(snapshotTime).getTime();
      if (Number.isNaN(prevMs) || (!Number.isNaN(nextMs) && nextMs > prevMs)) {
        latestAuditByUser.set(row.user_id, { payload, snapshotTime });
      }
    }

    const studentRows = (students || []) as StudentRow[];

    const items = studentRows.map((s) => {
      const response = responseByUser.get(s.user_id);
      const rawStatus = String(response?.status || '').trim();
      const status: StudentStatus =
        rawStatus === 'In Progress' || rawStatus === 'Completed' || rawStatus === 'Curang'
          ? rawStatus
          : 'Belum Mulai';

      const audit = latestAuditByUser.get(s.user_id);
      const optionOrderMap = audit?.payload.option_order_by_question || {};

      return {
        user_id: s.user_id,
        nama: s.nama,
        kelas: formatClassCsvDisplay(s.kelas, ', ') || s.kelas,
        status,
        start_time: response?.start_time || '',
        has_audit: Boolean(audit),
        snapshot_time: audit?.snapshotTime || '',
        random_mode: audit?.payload.random_mode || 'unknown',
        question_seed: audit ? audit.payload.question_seed : null,
        total_questions: audit ? audit.payload.total_questions : 0,
        question_order: audit ? audit.payload.question_order : [],
        option_order_count: Object.keys(optionOrderMap).length,
        option_order_by_question: optionOrderMap,
      };
    });

    items.sort((a, b) => {
      if (a.has_audit !== b.has_audit) return a.has_audit ? -1 : 1;
      const sw = statusWeight(a.status) - statusWeight(b.status);
      if (sw !== 0) return sw;
      return String(a.nama).localeCompare(String(b.nama), 'id', { sensitivity: 'base' });
    });

    return NextResponse.json({
      success: true,
      items,
      summary: {
        total_students: items.length,
        with_audit: items.filter((x) => x.has_audit).length,
        without_audit: items.filter((x) => !x.has_audit).length,
      },
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}
