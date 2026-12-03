import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';
import { formatClassCsvDisplay, normalizeClassToken } from '@/lib/class-utils';
import { isAdminOrKepsekRole } from '@/lib/role-access';

interface ImportSoalHistoryItem {
  id: string;
  userID: string;
  createdAt: string;
  subject: string;
  kelas: string;
  fileName: string;
  total: number;
  valid: number;
  invalid: number;
  duplicate: number;
  importable: number;
  imported: number;
  skipped: number;
  failedInsert: number;
  status: string;
  message: string;
}

interface LogRow {
  log_id: string;
  user_id: string;
  details: string;
  created_at: string;
}

async function verifySession(userID: string, token: string) {
  return await verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
}

function parseNumber(raw: unknown): number {
  const n = Number(raw || 0);
  return Number.isFinite(n) ? n : 0;
}

function parseLogDetails(detailText: string) {
  const fallback = {
    subject: '-',
    kelas: '-',
    fileName: '-',
    total: 0,
    valid: 0,
    invalid: 0,
    duplicate: 0,
    importable: 0,
    imported: 0,
    skipped: 0,
    failedInsert: 0,
    status: 'unknown',
    message: '',
  };

  if (!detailText) return fallback;
  if (!detailText.startsWith('IMPORT_SOAL|')) return fallback;

  try {
    const raw = JSON.parse(detailText.slice('IMPORT_SOAL|'.length)) as Record<string, unknown>;
    return {
      subject: String(raw.subject || '-'),
      kelas: formatClassCsvDisplay(String(raw.kelas || '-'), ', ') || '-',
      fileName: String(raw.fileName || '-'),
      total: parseNumber(raw.total),
      valid: parseNumber(raw.valid),
      invalid: parseNumber(raw.invalid),
      duplicate: parseNumber(raw.duplicate),
      importable: parseNumber(raw.importable),
      imported: parseNumber(raw.imported),
      skipped: parseNumber(raw.skipped),
      failedInsert: parseNumber(raw.failedInsert),
      status: String(raw.status || 'unknown'),
      message: String(raw.message || ''),
    };
  } catch {
    return fallback;
  }
}

function normalizeFilterText(raw: string) {
  return String(raw || '').trim().toLowerCase();
}

function parseDateStart(raw: string) {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseDateEnd(raw: string) {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(23, 59, 59, 999);
  return d;
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const userID = String(params.get('userID') || '').trim();
    const token = String(params.get('token') || '').trim();
    const limitParam = Number.parseInt(String(params.get('limit') || '15'), 10);
    const pageParam = Number.parseInt(String(params.get('page') || '1'), 10);
    const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(100, limitParam)) : 15;
    const page = Number.isFinite(pageParam) ? Math.max(1, pageParam) : 1;
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + limit;
    const subjectFilter = normalizeFilterText(String(params.get('subject') || ''));
    const kelasFilter = normalizeFilterText(String(params.get('kelas') || ''));
    const statusFilter = normalizeFilterText(String(params.get('status') || ''));
    const dateFrom = parseDateStart(String(params.get('dateFrom') || ''));
    const dateTo = parseDateEnd(String(params.get('dateTo') || ''));
    const fetchLimit = Math.min(Math.max((endIndex + limit) * 5, 200), 5000);

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' });
    }

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let query = supabaseAdmin
      .from('logs')
      .select('log_id, user_id, details, created_at')
      .eq('exam_id', 'IMPOR_SOAL')
      .order('created_at', { ascending: false })
      .limit(fetchLimit) as any;

    if (!isAdminOrKepsekRole(user.role)) {
      query = query.eq('user_id', userID);
    }

    if (dateFrom) {
      query = query.gte('created_at', dateFrom.toISOString());
    }
    if (dateTo) {
      query = query.lte('created_at', dateTo.toISOString());
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, message: `Gagal mengambil riwayat impor: ${error.message}` });
    }

    const rows = (Array.isArray(data) ? data : []) as LogRow[];
    const history: ImportSoalHistoryItem[] = rows.map((row) => {
      const parsed = parseLogDetails(String(row.details || ''));
      return {
        id: row.log_id,
        userID: row.user_id,
        createdAt: row.created_at,
        ...parsed,
      };
    });

    const filtered = history.filter((item) => {
      if (subjectFilter && normalizeFilterText(item.subject) !== subjectFilter) return false;
      if (kelasFilter && normalizeClassToken(item.kelas) !== normalizeClassToken(kelasFilter)) return false;
      if (statusFilter && statusFilter !== 'all' && normalizeFilterText(item.status) !== statusFilter) return false;

      if (dateFrom || dateTo) {
        const createdAt = new Date(item.createdAt);
        if (Number.isNaN(createdAt.getTime())) return false;
        if (dateFrom && createdAt.getTime() < dateFrom.getTime()) return false;
        if (dateTo && createdAt.getTime() > dateTo.getTime()) return false;
      }

      return true;
    });

    const paged = filtered.slice(startIndex, endIndex);
    const total = filtered.length;
    const hasMore = endIndex < total;

    return NextResponse.json({
      success: true,
      history: paged,
      pagination: {
        page,
        limit,
        total,
        hasMore,
      },
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` });
  }
}
