import { supabaseAdmin } from '@/lib/supabase';

export type CachedExamWindowRow = {
  exam_id: string;
  pin: string;
  subject: string;
  duration: number;
  kelas: string;
  start_date: string;
  end_date: string;
  status: string;
  jenis_ujian?: string | null;
};

export type CachedLandingExamRow = {
  subject: string;
  start_date: string;
  end_date: string;
  status: string;
  jenis_ujian?: string | null;
};

const EXAM_WINDOW_CACHE_TTL_MS = 10_000;
const LANDING_EXAMS_CACHE_TTL_MS = 15_000;
const QUESTION_COUNT_CACHE_TTL_MS = 20_000;

let cachedExamWindow: CachedExamWindowRow[] | null = null;
let examWindowExpiresAt = 0;
let inFlightExamWindow: Promise<CachedExamWindowRow[]> | null = null;

let cachedLandingExams: CachedLandingExamRow[] | null = null;
let landingExamsExpiresAt = 0;
let inFlightLandingExams: Promise<CachedLandingExamRow[]> | null = null;

const questionCountCache = new Map<string, { count: number; expiresAt: number }>();
const inFlightQuestionCounts = new Map<string, Promise<number>>();
const inFlightStatusSyncs = new Map<string, Promise<void>>();

/**
 * Mengambil jadwal ujian dalam rentang jendela ±7..+14 hari dari saat ini dengan
 * in-memory cache ber-TTL 10 detik dan request coalescing agar lonjakan login siswa
 * serentak tidak memicu full-table scan berulang ke tabel `exams`.
 */
export async function getCachedExamWindow(): Promise<CachedExamWindowRow[]> {
  const now = Date.now();
  if (cachedExamWindow && now < examWindowExpiresAt) {
    return cachedExamWindow;
  }

  if (inFlightExamWindow) {
    return inFlightExamWindow;
  }

  inFlightExamWindow = (async () => {
    try {
      const windowStartIso = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
      const windowEndIso = new Date(Date.now() + 14 * 24 * 3600_000).toISOString();

      const { data, error } = await supabaseAdmin
        .from('exams')
        .select('exam_id, pin, subject, duration, kelas, start_date, end_date, status, jenis_ujian')
        .gte('start_date', windowStartIso)
        .lte('start_date', windowEndIso)
        .order('start_date', { ascending: false });

      if (error) {
        return cachedExamWindow || [];
      }

      cachedExamWindow = (data || []) as CachedExamWindowRow[];
      examWindowExpiresAt = Date.now() + EXAM_WINDOW_CACHE_TTL_MS;
      return cachedExamWindow;
    } catch {
      return cachedExamWindow || [];
    } finally {
      inFlightExamWindow = null;
    }
  })();

  return inFlightExamWindow;
}

/**
 * Menyinkronkan perubahan status otomatis (Aktif/Non-Aktif) secara idempoten ke DB
 * dan langsung memperbarui cache memori agar ratusan login serentak tidak memicu
 * ratusan query UPDATE identik.
 */
export async function syncExamStatusFromLogin(examId: string, newStatus: 'Aktif' | 'Non-Aktif'): Promise<void> {
  const id = String(examId || '').trim();
  if (!id) return;

  const targetRow = cachedExamWindow?.find((row) => row.exam_id === id);
  if (targetRow && targetRow.status === newStatus) {
    return;
  }

  if (targetRow) {
    targetRow.status = newStatus;
  }

  const syncKey = `${id}:${newStatus}`;
  if (inFlightStatusSyncs.has(syncKey)) {
    return inFlightStatusSyncs.get(syncKey);
  }

  const job = (async () => {
    try {
      await supabaseAdmin
        .from('exams')
        .update({ status: newStatus })
        .eq('exam_id', id);
    } catch {
      // Abaikan kegagalan sinkronisasi status non-kritis agar login tidak gagal
    } finally {
      inFlightStatusSyncs.delete(syncKey);
    }
  })();

  inFlightStatusSyncs.set(syncKey, job);
  return job;
}

/**
 * Mengambil ringkasan ujian aktif untuk halaman awal (`/`) dengan cache singkat 15 detik
 * dan filter langsung di level query agar tidak menarik seluruh histori ujian.
 */
export async function getCachedLandingExams(): Promise<CachedLandingExamRow[]> {
  const now = Date.now();
  if (cachedLandingExams && now < landingExamsExpiresAt) {
    return cachedLandingExams;
  }

  if (inFlightLandingExams) {
    return inFlightLandingExams;
  }

  inFlightLandingExams = (async () => {
    try {
      const { data, error } = await supabaseAdmin
        .from('exams')
        .select('subject, start_date, end_date, status, jenis_ujian')
        .in('status', ['Aktif', 'aktif'])
        .order('start_date', { ascending: true });

      if (error) {
        return cachedLandingExams || [];
      }

      cachedLandingExams = (data || []) as CachedLandingExamRow[];
      landingExamsExpiresAt = Date.now() + LANDING_EXAMS_CACHE_TTL_MS;
      return cachedLandingExams;
    } catch {
      return cachedLandingExams || [];
    } finally {
      inFlightLandingExams = null;
    }
  })();

  return inFlightLandingExams;
}

/**
 * Mengambil jumlah butir soal per `exam_id` dengan cache memori 20 detik
 * dan request coalescing untuk menekan query COUNT(*) berulang saat login serentak.
 */
export async function getCachedExamQuestionCount(examId: string): Promise<number> {
  const id = String(examId || '').trim();
  if (!id) return 0;

  const now = Date.now();
  const cached = questionCountCache.get(id);
  if (cached && now < cached.expiresAt) {
    return cached.count;
  }

  const existingFlight = inFlightQuestionCounts.get(id);
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async () => {
    try {
      const { count, error } = await supabaseAdmin
        .from('questions')
        .select('question_id', { count: 'exact', head: true })
        .eq('exam_id', id);

      if (error) {
        return cached?.count ?? 0;
      }

      const resolved = count || 0;
      questionCountCache.set(id, {
        count: resolved,
        expiresAt: Date.now() + QUESTION_COUNT_CACHE_TTL_MS,
      });
      return resolved;
    } catch {
      return cached?.count ?? 0;
    } finally {
      inFlightQuestionCounts.delete(id);
    }
  })();

  inFlightQuestionCounts.set(id, job);
  return job;
}

export function invalidateExamScheduleCache(): void {
  cachedExamWindow = null;
  examWindowExpiresAt = 0;
  cachedLandingExams = null;
  landingExamsExpiresAt = 0;
}

export function invalidateQuestionCountCache(examId?: string): void {
  if (examId) {
    questionCountCache.delete(String(examId).trim());
    return;
  }
  questionCountCache.clear();
}
