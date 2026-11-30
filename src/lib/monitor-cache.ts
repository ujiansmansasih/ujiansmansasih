// src/lib/monitor-cache.ts
// Short-lived in-memory cache + request coalescing khusus endpoint Monitor Ujian
// agar banyak tab pengawas yang polling bersamaan berbagi 1 eksekusi query database.

import { supabaseAdmin } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabase-pagination';

type CacheEntry<T> = {
  data: T;
  expiresAt: number;
};

export type ActiveStudentRow = {
  user_id: string;
  nama: string;
  kelas: string;
};

export type UserSummaryCounts = {
  totalUsers: number;
  activeUsers: number;
};

const MONITOR_STUDENTS_TTL_MS = 4_000;
const MONITOR_SUMMARY_TTL_MS = 5_000;
const ACTIVE_STUDENTS_TTL_MS = 30_000;
const USER_SUMMARY_TTL_MS = 30_000;
const ONLINE_PRESENCE_TTL_MS = 3_000;

const monitorStudentsCache = new Map<string, CacheEntry<unknown>>();
const inFlightMonitorStudents = new Map<string, Promise<unknown>>();

const monitorSummaryCache = new Map<string, CacheEntry<unknown>>();
const inFlightMonitorSummary = new Map<string, Promise<unknown>>();

let onlinePresenceCache: CacheEntry<unknown> | null = null;
let inFlightOnlinePresence: Promise<unknown> | null = null;

let activeStudentsCache: CacheEntry<ActiveStudentRow[]> | null = null;
let inFlightActiveStudents: Promise<ActiveStudentRow[]> | null = null;

let userSummaryCache: CacheEntry<UserSummaryCounts> | null = null;
let inFlightUserSummary: Promise<UserSummaryCounts> | null = null;

/**
 * Mengambil seluruh daftar siswa aktif (terpaginasi melewati batas 1.000 baris PostgREST)
 * dengan cache memori 30 detik + request coalescing.
 */
export async function getCachedActiveStudents(): Promise<ActiveStudentRow[]> {
  const now = Date.now();
  if (activeStudentsCache && now < activeStudentsCache.expiresAt) {
    return activeStudentsCache.data;
  }

  if (inFlightActiveStudents) {
    return inFlightActiveStudents;
  }

  inFlightActiveStudents = (async () => {
    try {
      const { data, error } = await fetchAllRows<ActiveStudentRow>((from, to) =>
        supabaseAdmin
          .from('users')
          .select('user_id, nama, kelas')
          .eq('role', 'Siswa')
          .eq('is_active', true)
          .order('user_id', { ascending: true })
          .range(from, to)
      );

      if (error) {
        if (activeStudentsCache) return activeStudentsCache.data;
        throw error;
      }

      activeStudentsCache = {
        data,
        expiresAt: Date.now() + ACTIVE_STUDENTS_TTL_MS,
      };
      return data;
    } finally {
      inFlightActiveStudents = null;
    }
  })();

  return inFlightActiveStudents;
}

export async function getOrComputeMonitorStudents<T>(
  examId: string,
  compute: () => Promise<T>
): Promise<T> {
  const key = String(examId || '').trim();
  const now = Date.now();
  const cached = monitorStudentsCache.get(key);
  if (cached && now < cached.expiresAt) {
    return cached.data as T;
  }

  const pending = inFlightMonitorStudents.get(key);
  if (pending) {
    return pending as Promise<T>;
  }

  const job = (async () => {
    try {
      const result = await compute();
      monitorStudentsCache.set(key, {
        data: result,
        expiresAt: Date.now() + MONITOR_STUDENTS_TTL_MS,
      });
      return result;
    } finally {
      inFlightMonitorStudents.delete(key);
    }
  })();

  inFlightMonitorStudents.set(key, job);
  return job;
}

export async function getOrComputeMonitorActiveSummary<T>(
  cacheKey: string,
  compute: () => Promise<T>
): Promise<T> {
  const key = String(cacheKey || '').trim() || 'all';
  const now = Date.now();
  const cached = monitorSummaryCache.get(key);
  if (cached && now < cached.expiresAt) {
    return cached.data as T;
  }

  const pending = inFlightMonitorSummary.get(key);
  if (pending) {
    return pending as Promise<T>;
  }

  const job = (async () => {
    try {
      const result = await compute();
      monitorSummaryCache.set(key, {
        data: result,
        expiresAt: Date.now() + MONITOR_SUMMARY_TTL_MS,
      });
      return result;
    } finally {
      inFlightMonitorSummary.delete(key);
    }
  })();

  inFlightMonitorSummary.set(key, job);
  return job;
}

export function invalidateMonitorCache(examId?: string): void {
  if (examId) {
    monitorStudentsCache.delete(String(examId).trim());
  } else {
    monitorStudentsCache.clear();
  }
  monitorSummaryCache.clear();
}

export async function getCachedUserSummary(): Promise<UserSummaryCounts> {
  const now = Date.now();
  if (userSummaryCache && now < userSummaryCache.expiresAt) {
    return userSummaryCache.data;
  }

  if (inFlightUserSummary) {
    return inFlightUserSummary;
  }

  inFlightUserSummary = (async () => {
    try {
      const [totalRes, inactiveRes] = await Promise.all([
        supabaseAdmin
          .from('users')
          .select('user_id', { count: 'exact', head: true }),
        supabaseAdmin
          .from('users')
          .select('user_id', { count: 'exact', head: true })
          .eq('is_active', false),
      ]);

      if (totalRes.error || inactiveRes.error) {
        if (userSummaryCache) return userSummaryCache.data;
        throw totalRes.error || inactiveRes.error;
      }

      const totalUsers = Math.max(0, totalRes.count ?? 0);
      const inactiveUsers = Math.max(0, inactiveRes.count ?? 0);
      const summary: UserSummaryCounts = {
        totalUsers,
        activeUsers: Math.max(0, totalUsers - inactiveUsers),
      };

      userSummaryCache = {
        data: summary,
        expiresAt: Date.now() + USER_SUMMARY_TTL_MS,
      };
      return summary;
    } finally {
      inFlightUserSummary = null;
    }
  })();

  return inFlightUserSummary;
}

export async function getOrComputeOnlinePresence<T>(
  compute: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  if (onlinePresenceCache && now < onlinePresenceCache.expiresAt) {
    return onlinePresenceCache.data as T;
  }

  if (inFlightOnlinePresence) {
    return inFlightOnlinePresence as Promise<T>;
  }

  inFlightOnlinePresence = (async () => {
    try {
      const result = await compute();
      onlinePresenceCache = {
        data: result,
        expiresAt: Date.now() + ONLINE_PRESENCE_TTL_MS,
      };
      return result;
    } finally {
      inFlightOnlinePresence = null;
    }
  })();

  return inFlightOnlinePresence as Promise<T>;
}

export function invalidateOnlinePresenceCache(): void {
  onlinePresenceCache = null;
}

export function invalidateActiveStudentsCache(): void {
  activeStudentsCache = null;
  userSummaryCache = null;
  onlinePresenceCache = null;
  monitorStudentsCache.clear();
  monitorSummaryCache.clear();
}
