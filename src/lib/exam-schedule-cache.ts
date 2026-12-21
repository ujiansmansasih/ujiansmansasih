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

export type CachedExamRuntimeConfig = {
  subject?: string;
  shuffle_config: Record<string, boolean> | null;
  duration: number;
  start_date?: string;
  end_date: string;
  status: string;
};

export type CachedStudentQuestionRow = {
  question_id: string;
  exam_id: string;
  type: string;
  content: string;
  image_url?: string;
  options: unknown;
  is_required: boolean;
  point: number;
};

export type CachedScoringQuestionRow = {
  question_id: string;
  exam_id: string;
  type: string;
  options: unknown;
  correct_answer: string;
  point: number;
};

const EXAM_WINDOW_CACHE_TTL_MS = 30_000;
const LANDING_EXAMS_CACHE_TTL_MS = 60_000;
const QUESTION_COUNT_CACHE_TTL_MS = 60_000;
const EXAM_RUNTIME_CACHE_TTL_MS = 45_000;
const EXAM_QUESTIONS_CACHE_TTL_MS = 120_000;

let cachedExamWindow: CachedExamWindowRow[] | null = null;
let examWindowExpiresAt = 0;
let inFlightExamWindow: Promise<CachedExamWindowRow[]> | null = null;

let cachedLandingExams: CachedLandingExamRow[] | null = null;
let landingExamsExpiresAt = 0;
let inFlightLandingExams: Promise<CachedLandingExamRow[]> | null = null;

const questionCountCache = new Map<string, { count: number; expiresAt: number }>();
const inFlightQuestionCounts = new Map<string, Promise<number>>();
const inFlightStatusSyncs = new Map<string, Promise<void>>();

const examRuntimeCache = new Map<string, { data: CachedExamRuntimeConfig | null; expiresAt: number }>();
const inFlightExamRuntime = new Map<string, Promise<CachedExamRuntimeConfig | null>>();

const studentQuestionsCache = new Map<string, { data: CachedStudentQuestionRow[]; expiresAt: number }>();
const inFlightStudentQuestions = new Map<string, Promise<CachedStudentQuestionRow[] | null>>();

const scoringQuestionsCache = new Map<string, { data: CachedScoringQuestionRow[]; expiresAt: number }>();
const inFlightScoringQuestions = new Map<string, Promise<CachedScoringQuestionRow[] | null>>();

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

/**
 * Mengambil konfigurasi runtime ujian (durasi, end_date, status, shuffle_config)
 * per `exam_id` dengan cache 20 detik + request coalescing untuk menahan burst
 * pembukaan soal, autosave, dan submit serentak.
 */
export async function getCachedExamRuntimeConfig(examId: string): Promise<CachedExamRuntimeConfig | null> {
  const id = String(examId || '').trim();
  if (!id) return null;

  const now = Date.now();
  const cached = examRuntimeCache.get(id);
  if (cached && now < cached.expiresAt) {
    return cached.data;
  }

  const existingFlight = inFlightExamRuntime.get(id);
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async () => {
    try {
      const { data, error } = await supabaseAdmin
        .from('exams')
        .select('subject, shuffle_config, duration, start_date, end_date, status')
        .eq('exam_id', id)
        .maybeSingle();

      if (error) {
        return cached?.data ?? null;
      }

      const resolved = (data || null) as CachedExamRuntimeConfig | null;
      examRuntimeCache.set(id, {
        data: resolved,
        expiresAt: Date.now() + EXAM_RUNTIME_CACHE_TTL_MS,
      });
      return resolved;
    } catch {
      return cached?.data ?? null;
    } finally {
      inFlightExamRuntime.delete(id);
    }
  })();

  inFlightExamRuntime.set(id, job);
  return job;
}

/**
 * Mengambil paket soal siswa (tanpa kunci jawaban) per `exam_id` dengan cache 30 detik
 * + request coalescing sehingga 300 siswa membuka soal hanya memicu 1 query `questions`.
 */
export async function getCachedStudentExamQuestions(examId: string): Promise<CachedStudentQuestionRow[] | null> {
  const id = String(examId || '').trim();
  if (!id) return null;

  const now = Date.now();
  const cached = studentQuestionsCache.get(id);
  if (cached && now < cached.expiresAt) {
    return cached.data;
  }

  const existingFlight = inFlightStudentQuestions.get(id);
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async () => {
    try {
      const { data, error } = await supabaseAdmin
        .from('questions')
        .select('question_id, exam_id, type, content, image_url, options, is_required, point')
        .eq('exam_id', id);

      if (error || !data) {
        return cached?.data ?? null;
      }

      const resolved = data as CachedStudentQuestionRow[];
      studentQuestionsCache.set(id, {
        data: resolved,
        expiresAt: Date.now() + EXAM_QUESTIONS_CACHE_TTL_MS,
      });
      return resolved;
    } catch {
      return cached?.data ?? null;
    } finally {
      inFlightStudentQuestions.delete(id);
    }
  })();

  inFlightStudentQuestions.set(id, job);
  return job;
}

/**
 * Mengambil kolom minimal soal untuk penilaian otomatis (`submit`) dengan cache 30 detik
 * + request coalescing agar ratusan submit serentak tidak membaca kolom HTML besar berulang kali.
 */
export async function getCachedScoringQuestions(examId: string): Promise<CachedScoringQuestionRow[] | null> {
  const id = String(examId || '').trim();
  if (!id) return null;

  const now = Date.now();
  const cached = scoringQuestionsCache.get(id);
  if (cached && now < cached.expiresAt) {
    return cached.data;
  }

  const existingFlight = inFlightScoringQuestions.get(id);
  if (existingFlight) {
    return existingFlight;
  }

  const job = (async () => {
    try {
      const { data, error } = await supabaseAdmin
        .from('questions')
        .select('question_id, exam_id, type, options, correct_answer, point')
        .eq('exam_id', id);

      if (error || !data) {
        return cached?.data ?? null;
      }

      const resolved = data as CachedScoringQuestionRow[];
      scoringQuestionsCache.set(id, {
        data: resolved,
        expiresAt: Date.now() + EXAM_QUESTIONS_CACHE_TTL_MS,
      });
      return resolved;
    } catch {
      return cached?.data ?? null;
    } finally {
      inFlightScoringQuestions.delete(id);
    }
  })();

  inFlightScoringQuestions.set(id, job);
  return job;
}

export function invalidateExamScheduleCache(examId?: string): void {
  cachedExamWindow = null;
  examWindowExpiresAt = 0;
  cachedLandingExams = null;
  landingExamsExpiresAt = 0;
  if (examId) {
    examRuntimeCache.delete(String(examId).trim());
    return;
  }
  examRuntimeCache.clear();
}

export function invalidateQuestionCountCache(examId?: string): void {
  if (examId) {
    const cleanId = String(examId).trim();
    questionCountCache.delete(cleanId);
    studentQuestionsCache.delete(cleanId);
    scoringQuestionsCache.delete(cleanId);
    return;
  }
  questionCountCache.clear();
  studentQuestionsCache.clear();
  scoringQuestionsCache.clear();
}
