// src/lib/presence.ts
// Helper pelacakan pengguna online berbasis tabel UNLOGGED PostgreSQL (0 WAL Disk IO)
// dengan throttling per-instance dan non-fatal fallback agar tidak membebani login/ujian.

import { supabaseAdmin } from '@/lib/supabase';
import { invalidateOnlinePresenceCache } from '@/lib/monitor-cache';
import { isMissingRpcError } from '@/lib/supabase-pagination';

export const ONLINE_WINDOW_SECONDS = 180; // 3 menit (menjangkau heartbeat ujian 90-120 dtk + jitter)
const PRESENCE_WRITE_THROTTLE_MS = 30_000;
const PRESENCE_MAX_TRACKED_KEYS = 1000;
const PRESENCE_MISSING_RETRY_MS = 60_000;

type ThrottleEntry = {
  signature: string;
  writtenAt: number;
};

const writeThrottleMap = new Map<string, ThrottleEntry>();
let presenceMissingRetryAtMs = 0;

export type TouchPresenceParams = {
  userId: string;
  nama?: string | null;
  role?: string | null;
  kelas?: string | null;
  activity?: string | null;
  currentPath?: string | null;
  examId?: string | null;
  examSubject?: string | null;
  deviceLabel?: string | null;
  force?: boolean;
};

export function isMissingPresenceRelationError(err: unknown): boolean {
  if (isMissingRpcError(err)) return true;
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; message?: unknown };
  const code = String(rec.code || '').toUpperCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  const msg = String(rec.message || '').toLowerCase();
  return msg.includes('user_presence') && msg.includes('could not find');
}

export function formatDeviceLabel(userAgent: string | null | undefined): string {
  const ua = String(userAgent || '').trim();
  if (!ua) return '';

  let os = 'Perangkat';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone/i.test(ua)) os = 'iPhone';
  else if (/ipad/i.test(ua)) os = 'iPad';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os/i.test(ua)) os = 'macOS';
  else if (/cros/i.test(ua)) os = 'Chromebook';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser/i.test(ua)) browser = 'Samsung Browser';
  else if (/firefox/i.test(ua)) browser = 'Firefox';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return browser ? `${os} • ${browser}` : os;
}

const DASHBOARD_PATH_LABELS: Array<{ prefix: string; label: string }> = [
  { prefix: '/dashboard/bank-soal/progres-pengumpulan-soal', label: 'Progres Pengumpulan Soal' },
  { prefix: '/dashboard/bank-soal', label: 'Bank Soal' },
  { prefix: '/dashboard/pengguna-online', label: 'Pengguna Online' },
  { prefix: '/dashboard/users', label: 'Data Pengguna' },
  { prefix: '/dashboard/exams', label: 'Jadwal Ujian' },
  { prefix: '/dashboard/kisi-kisi', label: 'Administrasi Soal' },
  { prefix: '/dashboard/supervisi-ujian', label: 'Supervisi Soal' },
  { prefix: '/dashboard/kartu-ujian', label: 'Kartu Login' },
  { prefix: '/dashboard/monitor', label: 'Monitor Ujian' },
  { prefix: '/dashboard/results', label: 'Rekap Nilai' },
  { prefix: '/dashboard/hasil', label: 'Koreksi & Jawaban' },
  { prefix: '/dashboard/ujian-susulan', label: 'Ujian Susulan' },
  { prefix: '/dashboard/remidi-ujian', label: 'Remedial Ujian' },
  { prefix: '/dashboard/config', label: 'Pengaturan Aplikasi' },
  { prefix: '/dashboard', label: 'Dashboard' },
  { prefix: '/exam/result', label: 'Melihat Hasil Ujian' },
  { prefix: '/exam', label: 'Sedang Ujian' },
];

export function resolveActivityLabel(pathname: unknown, explicitActivity?: unknown): string {
  const explicit = String(explicitActivity || '').trim();
  if (explicit) return explicit.slice(0, 80);

  const cleanPath = String(pathname || '').trim().split('?')[0];
  if (!cleanPath) return 'Online';

  for (const item of DASHBOARD_PATH_LABELS) {
    if (cleanPath === item.prefix || cleanPath.startsWith(`${item.prefix}/`)) {
      return item.label;
    }
  }
  return 'Online';
}

function pruneLocalThrottleMap(now: number): void {
  if (writeThrottleMap.size <= PRESENCE_MAX_TRACKED_KEYS) return;
  for (const [key, entry] of writeThrottleMap.entries()) {
    if (now - entry.writtenAt > PRESENCE_WRITE_THROTTLE_MS * 2) {
      writeThrottleMap.delete(key);
    }
  }
  if (writeThrottleMap.size > PRESENCE_MAX_TRACKED_KEYS) {
    writeThrottleMap.clear();
  }
}

export async function touchUserPresence(params: TouchPresenceParams): Promise<void> {
  const userId = String(params.userId || '').trim();
  const now = Date.now();
  if (!userId || now < presenceMissingRetryAtMs) return;

  const activity = resolveActivityLabel(params.currentPath, params.activity);
  const currentPath = String(params.currentPath || '').trim().slice(0, 120);
  const examId = String(params.examId || '').trim().slice(0, 80);
  const examSubject = String(params.examSubject || '').trim().slice(0, 120);
  const deviceLabel = String(params.deviceLabel || '').trim().slice(0, 60);
  const signature = `${activity}|${currentPath}|${examId}|${examSubject}`;

  if (!params.force) {
    const prev = writeThrottleMap.get(userId);
    if (prev && prev.signature === signature && now - prev.writtenAt < PRESENCE_WRITE_THROTTLE_MS) {
      return;
    }
  }

  pruneLocalThrottleMap(now);
  writeThrottleMap.set(userId, { signature, writtenAt: now });

  try {
    const { error } = await supabaseAdmin.rpc('upsert_user_presence_v1', {
      p_user_id: userId,
      p_nama: params.nama ? String(params.nama).trim() : null,
      p_role: params.role ? String(params.role).trim() : null,
      p_kelas: params.kelas ? String(params.kelas).trim() : null,
      p_activity: activity,
      p_current_path: currentPath || null,
      p_exam_id: examId || null,
      p_exam_subject: examSubject || null,
      p_device_label: deviceLabel || null,
    });

    if (error) {
      if (isMissingPresenceRelationError(error)) {
        presenceMissingRetryAtMs = Date.now() + PRESENCE_MISSING_RETRY_MS;
      }
      writeThrottleMap.delete(userId);
    } else {
      presenceMissingRetryAtMs = 0;
      invalidateOnlinePresenceCache();
    }
  } catch {
    writeThrottleMap.delete(userId);
  }
}

export async function removeUserPresence(userIds: string | string[]): Promise<void> {
  const list = Array.from(
    new Set(
      (Array.isArray(userIds) ? userIds : [userIds])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  if (list.length === 0 || Date.now() < presenceMissingRetryAtMs) return;

  for (const id of list) {
    writeThrottleMap.delete(id);
  }

  try {
    const { error } = await supabaseAdmin
      .from('user_presence')
      .delete()
      .in('user_id', list);

    if (error) {
      if (isMissingPresenceRelationError(error)) {
        presenceMissingRetryAtMs = Date.now() + PRESENCE_MISSING_RETRY_MS;
      }
      return;
    }
    presenceMissingRetryAtMs = 0;
    invalidateOnlinePresenceCache();
  } catch {
    // Abaikan error presence non-kritis agar logout/reset tidak terganggu
  }
}
