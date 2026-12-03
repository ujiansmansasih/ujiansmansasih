// src/app/api/presence/online/route.ts
// Daftar pengguna yang online secara realtime (khusus Super Admin, Admin, dan Kepala Sekolah).

import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { getOrComputeOnlinePresence } from '@/lib/monitor-cache';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { isMissingPresenceRelationError, ONLINE_WINDOW_SECONDS } from '@/lib/presence';
import { formatClassCsvDisplay, formatGuruAssignmentDisplay } from '@/lib/class-utils';

export type OnlineUserItem = {
  user_id: string;
  nama: string;
  role: string;
  is_super_admin: boolean;
  kelas: string;
  activity: string;
  current_path: string;
  exam_id: string;
  exam_subject: string;
  device_label: string;
  last_seen_at: string;
  login_at: string;
};

export type OnlinePresenceCounts = {
  total: number;
  superAdmin: number;
  admin: number;
  kepalaSekolah: number;
  guru: number;
  siswa: number;
  inExam: number;
};

type OnlinePresenceSnapshot = {
  mode: 'realtime' | 'fallback';
  windowSeconds: number;
  serverTime: string;
  counts: OnlinePresenceCounts;
  users: OnlineUserItem[];
};

const ROLE_ORDER: Record<string, number> = {
  'Super Admin': 0,
  Admin: 1,
  'Kepala Sekolah': 2,
  Guru: 3,
  Siswa: 4,
};

let lastPruneAtMs = 0;
const PRUNE_INTERVAL_MS = 5 * 60 * 1000;

function computeCounts(items: OnlineUserItem[]): OnlinePresenceCounts {
  let superAdmin = 0;
  let admin = 0;
  let kepalaSekolah = 0;
  let guru = 0;
  let siswa = 0;
  let inExam = 0;

  for (const item of items) {
    if (item.is_super_admin) {
      superAdmin += 1;
    } else if (item.role === 'Admin') {
      admin += 1;
    } else if (item.role === 'Kepala Sekolah') {
      kepalaSekolah += 1;
    } else if (item.role === 'Guru') {
      guru += 1;
    } else if (item.role === 'Siswa') {
      siswa += 1;
      if (
        item.activity.toLowerCase().includes('ujian') &&
        !item.activity.toLowerCase().includes('selesai') &&
        !item.activity.toLowerCase().includes('hasil')
      ) {
        inExam += 1;
      }
    }
  }

  return {
    total: items.length,
    superAdmin,
    admin,
    kepalaSekolah,
    guru,
    siswa,
    inExam,
  };
}

function sortOnlineItems(items: OnlineUserItem[]): OnlineUserItem[] {
  return [...items].sort((a, b) => {
    const rankA = a.is_super_admin ? 0 : (ROLE_ORDER[a.role] ?? 9);
    const rankB = b.is_super_admin ? 0 : (ROLE_ORDER[b.role] ?? 9);
    if (rankA !== rankB) return rankA - rankB;

    const timeA = Date.parse(a.last_seen_at);
    const timeB = Date.parse(b.last_seen_at);
    const seenCmp = (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
    if (seenCmp !== 0) return seenCmp;

    return a.nama.localeCompare(b.nama, 'id', { sensitivity: 'base' });
  });
}

async function fetchFallbackSnapshot(nowIso: string): Promise<OnlinePresenceSnapshot> {
  // Fallback apabila migrasi 014_realtime_user_presence.sql belum diterapkan di Supabase:
  // Baca akun ber-session_token aktif + status In Progress tanpa mengekspos token/password.
  const [usersRes, inProgressRes] = await Promise.all([
    fetchAllRows<{
      user_id: string;
      nama: string;
      role: string;
      kelas: string | null;
      session_token: string | null;
      is_active: boolean | null;
    }>((from, to) =>
      supabaseAdmin
        .from('users')
        .select('user_id, nama, role, kelas, session_token, is_active')
        .neq('session_token', '')
        .order('user_id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<{
      user_id: string;
      exam_id: string;
      start_time: string | null;
    }>((from, to) =>
      supabaseAdmin
        .from('responses')
        .select('user_id, exam_id, start_time')
        .eq('status', 'In Progress')
        .order('response_id', { ascending: true })
        .range(from, to)
    ),
  ]);

  const inProgressByUser = new Map<string, { exam_id: string; start_time: string | null }>();
  const examIds = new Set<string>();
  for (const row of inProgressRes.data || []) {
    const uid = String(row.user_id || '').trim();
    const eid = String(row.exam_id || '').trim();
    if (uid && eid) {
      inProgressByUser.set(uid, { exam_id: eid, start_time: row.start_time });
      examIds.add(eid);
    }
  }

  const examSubjectMap = new Map<string, string>();
  if (examIds.size > 0) {
    const { data: examRows } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject')
      .in('exam_id', Array.from(examIds));
    for (const ex of examRows || []) {
      examSubjectMap.set(String(ex.exam_id), String(ex.subject || ''));
    }
  }

  const items: OnlineUserItem[] = (usersRes.data || [])
    .filter((u) => u.is_active !== false && String(u.session_token || '').trim() !== '')
    .map((u) => {
      const uid = String(u.user_id || '').trim();
      const role = String(u.role || '').trim();
      const isSuperAdmin = role === 'Admin' && uid.toLowerCase() === 'smansasihsmart';
      const activeResp = inProgressByUser.get(uid);
      const examSubject = activeResp ? examSubjectMap.get(activeResp.exam_id) || '' : '';

      return {
        user_id: uid,
        nama: String(u.nama || uid),
        role,
        is_super_admin: isSuperAdmin,
        kelas: role === 'Guru' ? formatGuruAssignmentDisplay(u.kelas) || '-' : formatClassCsvDisplay(u.kelas, ', ') || '-',
        activity: activeResp ? 'Sedang Ujian' : role === 'Siswa' ? 'Sesi Login Aktif' : 'Dashboard / Panel',
        current_path: activeResp ? '/exam' : role === 'Siswa' ? '/exam' : '/dashboard',
        exam_id: activeResp?.exam_id || '',
        exam_subject: examSubject,
        device_label: '',
        last_seen_at: activeResp?.start_time || '',
        login_at: activeResp?.start_time || '',
      };
    });

  const sorted = sortOnlineItems(items);
  return {
    mode: 'fallback',
    windowSeconds: ONLINE_WINDOW_SECONDS,
    serverTime: nowIso,
    counts: computeCounts(sorted),
    users: sorted,
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = String(searchParams.get('userID') || '').trim();
    const token = String(searchParams.get('token') || '').trim();
    const summaryOnly = searchParams.get('summaryOnly') === '1';

    if (!userID || !token) {
      return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const requester = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!requester) {
      return NextResponse.json(
        { error: 'Akses ditolak. Fitur pengguna online hanya untuk Super Admin, Admin, dan Kepala Sekolah.' },
        { status: 403 }
      );
    }

    const snapshot = await getOrComputeOnlinePresence<OnlinePresenceSnapshot>(async () => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const cutoffIso = new Date(nowMs - ONLINE_WINDOW_SECONDS * 1000).toISOString();

      const { data, error } = await fetchAllRows<{
        user_id: string;
        nama: string;
        role: string;
        kelas: string;
        activity: string;
        current_path: string;
        exam_id: string;
        exam_subject: string;
        device_label: string;
        last_seen_at: string;
        login_at: string;
      }>((from, to) =>
        supabaseAdmin
          .from('user_presence')
          .select('user_id, nama, role, kelas, activity, current_path, exam_id, exam_subject, device_label, last_seen_at, login_at')
          .gte('last_seen_at', cutoffIso)
          .order('last_seen_at', { ascending: false })
          .range(from, to)
      );

      if (error) {
        if (isMissingPresenceRelationError(error)) {
          return fetchFallbackSnapshot(nowIso);
        }
        throw error;
      }

      const items: OnlineUserItem[] = (data || []).map((row) => {
        const uid = String(row.user_id || '').trim();
        const role = String(row.role || '').trim();
        return {
          user_id: uid,
          nama: String(row.nama || uid),
          role,
          is_super_admin: role === 'Admin' && uid.toLowerCase() === 'smansasihsmart',
          kelas: role === 'Guru' ? formatGuruAssignmentDisplay(row.kelas) || '-' : formatClassCsvDisplay(row.kelas, ', ') || '-',
          activity: String(row.activity || 'Online'),
          current_path: String(row.current_path || ''),
          exam_id: String(row.exam_id || ''),
          exam_subject: String(row.exam_subject || ''),
          device_label: String(row.device_label || ''),
          last_seen_at: String(row.last_seen_at || nowIso),
          login_at: String(row.login_at || row.last_seen_at || nowIso),
        };
      });

      const sorted = sortOnlineItems(items);
      return {
        mode: 'realtime',
        windowSeconds: ONLINE_WINDOW_SECONDS,
        serverTime: nowIso,
        counts: computeCounts(sorted),
        users: sorted,
      };
    });

    if (snapshot.mode === 'realtime' && Date.now() - lastPruneAtMs >= PRUNE_INTERVAL_MS) {
      lastPruneAtMs = Date.now();
      after(async () => {
        try {
          await supabaseAdmin.rpc('prune_stale_user_presence_v1', { p_max_age_seconds: 900 });
        } catch {
          // Abaikan error prune non-kritis
        }
      });
    }

    if (summaryOnly) {
      return NextResponse.json(
        {
          mode: snapshot.mode,
          windowSeconds: snapshot.windowSeconds,
          serverTime: snapshot.serverTime,
          counts: snapshot.counts,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return NextResponse.json(
      { error: 'Gagal memuat daftar pengguna online: ' + String(err) },
      { status: 500 }
    );
  }
}
