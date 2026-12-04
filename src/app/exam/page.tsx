'use client';
// src/app/exam/page.tsx

import { useState, useEffect, useRef, useCallback, useMemo, memo, type MutableRefObject } from 'react';
import { useRouter } from 'next/navigation';
import { SessionUser } from '@/types';
import ExamWatermark from './exam-watermark';
import KepsekPostLoginBanner from '@/components/kepsek-post-login-banner';
import DeviceTelemetryReporter from '@/components/device-telemetry-reporter';
import type { GeofenceEvaluation } from '@/lib/device-telemetry';
import {
  EXAM_BLUR_VIOLATION_GRACE_MS,
  EXAM_HIDDEN_VIOLATION_GRACE_MS,
  MAX_EXAM_VIOLATIONS,
} from '@/lib/exam-security';

interface Question {
  question_id: string;
  type: string;
  content: string;
  image_url?: string;
  options: unknown;
  is_required: boolean;
  point: number;
}

type Answers = Record<string, unknown>;

const MAX_VIOLATIONS = MAX_EXAM_VIOLATIONS;
// Further optimized intervals to resolve Supabase "exhausting resources" warning
// Changed from 25-45s → 60-90s → 90-120s to reduce connection pool pressure
// Reduces database queries by ~85% while maintaining data integrity via offline cache
const HEARTBEAT_MIN_MS = 90000;      // 90 seconds (up from 60s)
const HEARTBEAT_MAX_MS = 120000;     // 120 seconds (up from 90s)
const AUTO_SYNC_MIN_MS = 90000;      // 90 seconds (up from 60s)
const AUTO_SYNC_MAX_MS = 120000;     // 120 seconds (up from 90s)
const ANSWER_BATCH_SYNC_DELAY_MS = 45000; // Batch answer changes instead of syncing every click/keystroke
const HEARTBEAT_SKIP_AFTER_SERVER_VALIDATION_MS = 75000;
// Allow more tolerance for temporary network/server issues during connection pool recovery
const INVALID_SESSION_WARNING_GRACE = 6;  // Up from 5 - even more forgiving for free tier

type LogoutReason = 'reset' | 'force_submit' | 'invalid_session' | 'blocked_curang' | 'unknown';

type CachedQuestionPayload = {
  questions: Question[];
  savedAt: string;
};

type CachedUiPayload = {
  currentIdx: number;
  flagged: string[];
  savedAt: string;
};

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getExamStorageKeys(examId: string, userId: string) {
  return {
    timerKey: `timer_${examId}`,
    offlineAnswersKey: `offline_answers_${examId}_${userId}`,
    offlineQuestionsKey: `offline_questions_${examId}_${userId}`,
    offlineUiKey: `offline_ui_${examId}_${userId}`,
    pendingSyncKey: `pending_sync_${examId}_${userId}`,
    violationCountKey: `violation_count_${examId}_${userId}`,
  };
}

function normalizeLogoutReason(input: unknown): LogoutReason {
  const reasonRaw = String(input || 'invalid_session');
  return reasonRaw === 'reset'
    ? 'reset'
    : reasonRaw === 'force_submit'
      ? 'force_submit'
      : reasonRaw === 'blocked_curang'
        ? 'blocked_curang'
        : reasonRaw === 'invalid_session'
          ? 'invalid_session'
          : 'unknown';
}

function randomBetweenMs(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function serializeAnswersForSync(value: Answers): string {
  try {
    return JSON.stringify(value || {});
  } catch {
    return '';
  }
}

function isQuestionUnanswered(q: Question, ans: unknown): boolean {
  if (ans === undefined || ans === '') return true;
  // PG_KOMPLEKS wajib minimal 2 jawaban
  if (q.type === 'PG_KOMPLEKS') {
    return !Array.isArray(ans) || ans.length < 2;
  }
  if (Array.isArray(ans)) return ans.length === 0;
  return false;
}

function playWarningSound(type: 'warning' | 'alert' = 'warning') {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (type === 'warning') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.22);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.38);
    }
  } catch {
    // AudioContext might be prevented without user gesture
  }
}

function formatTime(secs: number) {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const ExamCountdownTimer = memo(function ExamCountdownTimer({
  active,
  stopped,
  initialSeconds,
  deadlineMsRef,
  timerKey,
  syncVersion,
  fiveMinAlertHandledRef,
  onFiveMinAlert,
  onExpired,
}: {
  active: boolean;
  stopped: boolean;
  initialSeconds: number;
  deadlineMsRef: MutableRefObject<number | null>;
  timerKey: string | null;
  syncVersion: number;
  fiveMinAlertHandledRef: MutableRefObject<boolean>;
  onFiveMinAlert: () => void;
  onExpired: () => void;
}) {
  const [timeLeft, setTimeLeft] = useState(initialSeconds);
  const onFiveMinAlertRef = useRef(onFiveMinAlert);
  const onExpiredRef = useRef(onExpired);

  useEffect(() => {
    onFiveMinAlertRef.current = onFiveMinAlert;
    onExpiredRef.current = onExpired;
  }, [onFiveMinAlert, onExpired]);

  useEffect(() => {
    setTimeLeft(initialSeconds);
  }, [initialSeconds, syncVersion]);

  useEffect(() => {
    if (!active || stopped) return;

    const persistTimer = (secs: number) => {
      if (!timerKey) return;
      try {
        sessionStorage.setItem(timerKey, String(secs));
      } catch {
        // Abaikan kegagalan storage.
      }
    };

    const tickTimer = () => {
      const deadline = deadlineMsRef.current;
      if (!deadline) return;
      const next = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setTimeLeft(next);
      if (next % 5 === 0 || next <= 5) {
        persistTimer(next);
      }
      if (next > 0 && next <= 300 && !fiveMinAlertHandledRef.current) {
        fiveMinAlertHandledRef.current = true;
        onFiveMinAlertRef.current();
      }
      if (next <= 0) {
        onExpiredRef.current();
      }
    };

    const handlePageHide = () => {
      const deadline = deadlineMsRef.current;
      if (!deadline) return;
      persistTimer(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };

    tickTimer();
    const id = setInterval(tickTimer, 1000);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      clearInterval(id);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [active, stopped, deadlineMsRef, timerKey, syncVersion, fiveMinAlertHandledRef]);

  const timerDanger = timeLeft < 300;
  const timerWarning = !timerDanger && timeLeft <= 900;

  return (
    <div
      className={`timer-capsule text-xs sm:text-sm ${
        timerDanger
          ? 'animate-pulse border-red-400 bg-red-500/20'
          : timerWarning
            ? 'border-amber-300/80 bg-amber-500/20'
            : ''
      }`}
      title={
        timerDanger
          ? 'Sisa waktu kurang dari 5 menit!'
          : timerWarning
            ? 'Sisa waktu 15 menit atau kurang'
            : 'Sisa waktu pengerjaan ujian'
      }
    >
      <i className={`fas fa-clock ${timerDanger ? 'text-red-400' : timerWarning ? 'text-amber-300' : ''}`} />
      <span className={`font-bold ${timerDanger ? 'text-red-300' : timerWarning ? 'text-amber-200' : ''}`}>
        {formatTime(timeLeft)}
      </span>
    </div>
  );
});

export default function ExamPage() {
  const router = useRouter();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Answers>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [initialTimeLeft, setInitialTimeLeft] = useState(0);
  const [timerSyncVersion, setTimerSyncVersion] = useState(0);
  const [timerStopped, setTimerStopped] = useState(false);
  const [loading, setLoading] = useState(true);
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [violations, setViolations] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'saved' | 'offline'>('idle');
  const [loadError, setLoadError] = useState('');
  const [restoredFromRecovery, setRestoredFromRecovery] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [fontSize, setFontSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [showFiveMinAlert, setShowFiveMinAlert] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine;
  });
  const [confirmModal, setConfirmModal] = useState<{
    show: boolean;
    unansweredCount: number;
    unansweredNums: number[];
    firstUnanswered: number;
  }>({ show: false, unansweredCount: 0, unansweredNums: [], firstUnanswered: 0 });
  const [violationModal, setViolationModal] = useState<{
    show: boolean;
    count: number;
    message: string;
  }>({ show: false, count: 0, message: '' });
  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [geofenceEnabled, setGeofenceEnabled] = useState(false);
  const [geofenceBlockMessage, setGeofenceBlockMessage] = useState('');
  const [telemetryRefreshSeq, setTelemetryRefreshSeq] = useState(0);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const syncRef = useRef<NodeJS.Timeout | null>(null);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const violationsRef = useRef(0);
  const answersRef = useRef<Answers>({});
  const sessionRef = useRef<SessionUser | null>(null);
  const deadlineHandledRef = useRef(false);
  const deadlineMsRef = useRef<number | null>(null);
  const submittingRef = useRef(false);
  const fiveMinAlertHandledRef = useRef(false);
  const violationThrottleRef = useRef<Record<string, number>>({});
  const violationModalOpenRef = useRef(false);
  const lastGlobalViolationAtRef = useRef(0);
  const violationGraceUntilRef = useRef(0);
  const forceSubmitByViolationRef = useRef(false);
  const wasInFullscreenRef = useRef(false);
  const fullscreenAttemptedRef = useRef(false);
  const kickedOutRef = useRef(false);
  const invalidSessionFailuresRef = useRef(0);
  const invalidSessionNoticeShownRef = useRef(false);
  const hasUnsyncedChangesRef = useRef(false);
  const lastSyncedAnswersRef = useRef(serializeAnswersForSync({}));
  const syncInFlightRef = useRef(false);
  const syncRetryCountRef = useRef(0);
  const syncRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const questionsFetchInFlightRef = useRef(false);
  const lastServerValidationAtRef = useRef(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('exam_font_size');
      if (saved === 'sm' || saved === 'md' || saved === 'lg') {
        setFontSize(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSetFontSize = (size: 'sm' | 'md' | 'lg') => {
    setFontSize(size);
    try {
      localStorage.setItem('exam_font_size', size);
    } catch {
      // ignore
    }
  };

  const clearExamRecoveryCache = useCallback((s: SessionUser) => {
    if (!s.examData) return;
    const keys = getExamStorageKeys(s.examData.id, s.userID);
    sessionStorage.removeItem(keys.timerKey);
    try {
      localStorage.removeItem(keys.offlineAnswersKey);
      localStorage.removeItem(keys.offlineQuestionsKey);
      localStorage.removeItem(keys.offlineUiKey);
      localStorage.removeItem(keys.pendingSyncKey);
      localStorage.removeItem(keys.violationCountKey);
    } catch {
      // Abaikan kegagalan storage.
    }
  }, []);

  const forceLogoutToLogin = useCallback((
    message: string,
    reason: LogoutReason = 'unknown'
  ) => {
    if (kickedOutRef.current) return;
    kickedOutRef.current = true;
    setTimerStopped(true);

    if (timerRef.current) clearInterval(timerRef.current);
    if (syncRef.current) clearTimeout(syncRef.current);
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);

    const s = sessionRef.current;
    if (s) {
      clearExamRecoveryCache(s);
    }

    try {
      sessionStorage.removeItem('ujianSession');
    } catch {
      // Abaikan kegagalan storage.
    }

    if (message) alert(message);
    router.replace('/');
  }, [clearExamRecoveryCache, router]);

  const handleSessionLogoutSignal = useCallback((
    payload: Record<string, unknown>,
    defaultMessage: string
  ): boolean => {
    const reason = normalizeLogoutReason(payload.reason);
    const message = String(payload.message || defaultMessage);

    if (reason === 'invalid_session') {
      invalidSessionFailuresRef.current += 1;
      setSyncStatus('offline');

      if (
        invalidSessionFailuresRef.current >= INVALID_SESSION_WARNING_GRACE &&
        !invalidSessionNoticeShownRef.current
      ) {
        invalidSessionNoticeShownRef.current = true;
        alert(
          'Verifikasi sesi sempat gagal beberapa kali. Jawaban tetap disimpan lokal dan sistem akan mencoba sinkron otomatis. ' +
          'Tetap lanjutkan ujian; hubungi pengawas jika status tersimpan tidak kembali normal.'
        );
      }

      return false;
    } else {
      invalidSessionFailuresRef.current = 0;
      invalidSessionNoticeShownRef.current = false;
    }

    forceLogoutToLogin(message, reason);
    return true;
  }, [forceLogoutToLogin]);

  useEffect(() => {
    let isCancelled = false;
    let retryTimeout: NodeJS.Timeout | null = null;

    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) { router.replace('/'); return; }
    const s: SessionUser = JSON.parse(raw);
    if (s.role !== 'Siswa' || !s.examData) { router.replace('/'); return; }
    setSession(s);
    sessionRef.current = s;
    setLoadError('');
    setRestoredFromRecovery(false);
    if (typeof navigator !== 'undefined') {
      setIsOnline(navigator.onLine);
    }

    const keys = getExamStorageKeys(s.examData.id, s.userID);
    const duration = s.examData.duration * 60;
    const savedTime = Number(sessionStorage.getItem(keys.timerKey));
    const initialTime = Number.isFinite(savedTime) && savedTime > 0 ? savedTime : duration;
    deadlineMsRef.current = Date.now() + initialTime * 1000;
    setInitialTimeLeft(initialTime);
    setTimerSyncVersion((v) => v + 1);

    const restoredViolation = Number(localStorage.getItem(keys.violationCountKey) || 0);
    if (Number.isFinite(restoredViolation) && restoredViolation > 0) {
      violationsRef.current = restoredViolation;
      setViolations(restoredViolation);
    } else {
      violationsRef.current = 0;
      setViolations(0);
    }

    try {
      const cachedUi = safeJsonParse<CachedUiPayload | null>(localStorage.getItem(keys.offlineUiKey), null);
      if (cachedUi) {
        setCurrentIdx(Math.max(0, Number(cachedUi.currentIdx || 0)));
        setFlagged(new Set((cachedUi.flagged || []).filter(Boolean)));
      }
    } catch {
      // Abaikan kegagalan restore UI.
    }

    let restoredFromCache = false;
    try {
      const cachedQuestions = safeJsonParse<CachedQuestionPayload | null>(localStorage.getItem(keys.offlineQuestionsKey), null);
      if (cachedQuestions && Array.isArray(cachedQuestions.questions) && cachedQuestions.questions.length > 0) {
        setQuestions(cachedQuestions.questions);
        setLoading(false);
        restoredFromCache = true;
      }
    } catch {
      // Abaikan cache soal rusak.
    }

    try {
      const offlineAnswers = safeJsonParse<Answers>(localStorage.getItem(keys.offlineAnswersKey), {});
      if (Object.keys(offlineAnswers).length > 0) {
        setAnswers(offlineAnswers);
        answersRef.current = offlineAnswers;
        restoredFromCache = true;
      }
    } catch {
      // Abaikan cache jawaban rusak.
    }

    if (restoredFromCache) {
      setRestoredFromRecovery(true);
    }

    const fetchQuestions = async (retryCount = 0): Promise<void> => {
      questionsFetchInFlightRef.current = true;
      try {
        const isStandalone =
          typeof window !== 'undefined' &&
          (window.matchMedia?.('(display-mode: standalone)')?.matches ||
            (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
        const res = await fetch(
          `/api/exams/questions?examID=${s.examData!.id}&userID=${s.userID}&token=${s.token}`,
          {
            cache: 'no-store',
            headers: isStandalone ? { 'x-exam-standalone': 'true' } : undefined,
          }
        );

        // Jika server sibuk / rate limited saat pembukaan soal serentak, retry otomatis dengan backoff
        if ((res.status === 429 || res.status >= 500) && retryCount < 3) {
          const retryDelayMs = 900 * Math.pow(2, retryCount) + Math.floor(Math.random() * 600);
          retryTimeout = setTimeout(() => {
            if (!isCancelled) void fetchQuestions(retryCount + 1);
          }, retryDelayMs);
          return;
        }

        const d = await res.json();

        // Jika sesi belum tersimpan di DB, retry hingga 2x.
        if (d.error && String(d.error).includes('Sesi') && retryCount < 2) {
          retryTimeout = setTimeout(() => {
            if (!isCancelled) void fetchQuestions(retryCount + 1);
          }, 1500);
          return;
        }

        if (d.error) {
          const msg = String(d.error || 'Gagal memuat soal.');
          const msgLower = msg.toLowerCase();
          if (
            msgLower.includes('sesi') ||
            msgLower.includes('login') ||
            msgLower.includes('akses ditolak') ||
            msgLower.includes('diskualifikasi') ||
            msgLower.includes('selesai') ||
            msgLower.includes('habis')
          ) {
            forceLogoutToLogin(msg, 'invalid_session');
            return;
          }
          if (!isCancelled) {
            setLoadError(msg);
            setLoading(false);
          }
          return;
        }

        lastServerValidationAtRef.current = Date.now();
        if (d.watermarkEnabled !== undefined && !isCancelled) {
          setWatermarkEnabled(Boolean(d.watermarkEnabled));
        }
        if (d.geofenceEnabled !== undefined && !isCancelled) {
          const nextGeofenceEnabled = Boolean(d.geofenceEnabled);
          setGeofenceEnabled(nextGeofenceEnabled);
          if (!nextGeofenceEnabled) setGeofenceBlockMessage('');
        }
        const serverViolations = Number(d.violationCount);
        if (Number.isFinite(serverViolations) && !isCancelled) {
          if (serverViolations <= 0) {
            violationsRef.current = 0;
            setViolations(0);
            try {
              localStorage.removeItem(keys.violationCountKey);
            } catch {
              // Abaikan kegagalan storage.
            }
          } else {
            const syncedCount = Math.max(violationsRef.current, serverViolations);
            violationsRef.current = syncedCount;
            setViolations(syncedCount);
            try {
              localStorage.setItem(keys.violationCountKey, String(syncedCount));
            } catch {
              // Abaikan kegagalan storage.
            }
            if (syncedCount >= MAX_VIOLATIONS) {
              forceSubmitByViolationRef.current = true;
              forceLogoutToLogin(
                `Batas pelanggaran (${MAX_VIOLATIONS}x) tercapai. Akses ujian Anda telah dihentikan.`,
                'blocked_curang'
              );
              return;
            }
          }
        }
        const freshQuestions = Array.isArray(d.questions) ? d.questions as Question[] : [];
        if (!isCancelled) setQuestions(freshQuestions);
        try {
          localStorage.setItem(keys.offlineQuestionsKey, JSON.stringify({
            questions: freshQuestions,
            savedAt: new Date().toISOString(),
          } satisfies CachedQuestionPayload));
        } catch {
          // Abaikan jika storage penuh.
        }

        // Sinkronkan sisa waktu dengan server agar reload/resume/perpanjangan durasi tetap akurat.
        // Prioritaskan serverRemaining dari server; gunakan sessionStorage hanya sebagai fallback bila serverRemaining tidak valid.
        const serverRemaining = Number(d.remainingSeconds);
        const fromStorage = Number(sessionStorage.getItem(keys.timerKey));
        let resolvedTime = duration;
        if (Number.isFinite(serverRemaining) && serverRemaining >= 0) {
          resolvedTime = Math.floor(serverRemaining);
        } else if (Number.isFinite(fromStorage) && fromStorage > 0) {
          resolvedTime = Math.min(duration, Math.floor(fromStorage));
        }
        deadlineMsRef.current = Date.now() + resolvedTime * 1000;
        if (resolvedTime > 300) {
          fiveMinAlertHandledRef.current = false;
        }
        if (!isCancelled) {
          setInitialTimeLeft(resolvedTime);
          setTimerSyncVersion((v) => v + 1);
        }
        sessionStorage.setItem(keys.timerKey, String(resolvedTime));
        if (d.examSchedule && s.examData) {
          const parsedServerNow = Date.parse(String(d.examSchedule.serverNowIso || ''));
          const clockOffsetMs = Number.isFinite(parsedServerNow)
            ? parsedServerNow - Date.now()
            : s.examData.clockOffsetMs;
          const updatedSession: SessionUser = {
            ...s,
            examData: {
              ...s.examData,
              startDate: String(d.examSchedule.startDate || s.examData.startDate || ''),
              endDate: String(d.examSchedule.endDate || s.examData.endDate || ''),
              deadlineIso: String(d.examSchedule.deadlineIso || s.examData.deadlineIso || ''),
              clockOffsetMs,
            },
          };
          sessionRef.current = updatedSession;
          try {
            sessionStorage.setItem('ujianSession', JSON.stringify(updatedSession));
          } catch {
            // Abaikan bila gagal memperbarui metadata jadwal pada sessionStorage.
          }
        }

        let finalAnswers = (d.savedAnswers || {}) as Answers;
        let finalAnswersNeedSync = false;
        try {
          const offlineAnswers = safeJsonParse<Answers>(localStorage.getItem(keys.offlineAnswersKey), {});
          const hasPendingSync = Boolean(localStorage.getItem(keys.pendingSyncKey));
          const onlineCount = Object.keys(finalAnswers).length;
          const offlineCount = Object.keys(offlineAnswers).length;
          // Pertahankan jawaban lokal baik saat jumlah jawaban lebih banyak maupun saat ada
          // perubahan jawaban yang belum tersinkron (pendingSync) agar edit jawaban tidak hilang saat reload.
          if (offlineCount > onlineCount || (hasPendingSync && offlineCount > 0)) {
            finalAnswers = { ...finalAnswers, ...offlineAnswers };
            finalAnswersNeedSync = true;
            setTimeout(() => {
              if (!isCancelled && !submittingRef.current && !deadlineHandledRef.current && !kickedOutRef.current) {
                void syncToServer(answersRef.current, false, { force: true });
              }
            }, 1800);
          }
        } catch {
          // Abaikan cache rusak.
        }

        const finalAnswersPayload = serializeAnswersForSync(finalAnswers);
        if (finalAnswersNeedSync) {
          hasUnsyncedChangesRef.current = true;
        } else {
          lastSyncedAnswersRef.current = finalAnswersPayload;
          hasUnsyncedChangesRef.current = false;
        }

        if (Object.keys(finalAnswers).length > 0 && !isCancelled) {
          setAnswers(finalAnswers);
          answersRef.current = finalAnswers;
        }

        if (!isCancelled) {
          setLoadError('');
          setLoading(false);
        }
      } catch {
        if (retryCount < 3 && !isCancelled) {
          const retryDelayMs = 1000 * Math.pow(2, retryCount) + Math.floor(Math.random() * 500);
          retryTimeout = setTimeout(() => {
            if (!isCancelled) void fetchQuestions(retryCount + 1);
          }, retryDelayMs);
          return;
        }
        if (!isCancelled) {
          setLoadError('Koneksi bermasalah. Menjalankan mode pemulihan lokal, data akan tersinkron saat online.');
          setLoading(false);
        }
      } finally {
        questionsFetchInFlightRef.current = false;
      }
    };

    void fetchQuestions();
    return () => {
      isCancelled = true;
      questionsFetchInFlightRef.current = false;
      if (retryTimeout) clearTimeout(retryTimeout);
    };
  }, [forceLogoutToLogin, router, reloadSeq]);

  const handleFiveMinAlert = useCallback(() => {
    setShowFiveMinAlert(true);
    playWarningSound('alert');
  }, []);

  useEffect(() => {
    if (!session || loading) return;
    let stopped = false;

    const scheduleAutoSync = () => {
      syncRef.current = setTimeout(() => {
        if (stopped) return;
        void syncToServer(answersRef.current, false);
        scheduleAutoSync();
      }, randomBetweenMs(AUTO_SYNC_MIN_MS, AUTO_SYNC_MAX_MS));
    };

    scheduleAutoSync();
    return () => {
      stopped = true;
      if (syncRef.current) clearTimeout(syncRef.current);
    };
  }, [session, loading]);

  useEffect(() => {
    if (!session?.examData || loading) return;
    let stopped = false;

    const checkSessionState = async () => {
      const s = sessionRef.current;
      if (stopped || kickedOutRef.current || submittingRef.current || deadlineHandledRef.current || !s?.examData) return;
      if (questionsFetchInFlightRef.current) return;
      if ((Date.now() - lastServerValidationAtRef.current) < HEARTBEAT_SKIP_AFTER_SERVER_VALIDATION_MS) {
        return;
      }
      try {
        const res = await fetch(
          `/api/exam/session-state?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}&examID=${encodeURIComponent(s.examData.id)}`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        if (!data) return;

        if (data.action === 'keepalive') {
          invalidSessionFailuresRef.current = 0;
          invalidSessionNoticeShownRef.current = false;
          lastServerValidationAtRef.current = Date.now();
        }

        // Handle 503 (Service Unavailable) more gracefully
        // This is common with Supabase free tier when connection pool is exhausted
        if (res.status === 503) {
          invalidSessionFailuresRef.current += 1;
          setSyncStatus('offline');
          // Don't logout - just increment counter and wait for next retry
          return;
        }

        if (!res.ok) return;

        if (data.action === 'logout') {
          handleSessionLogoutSignal(data, 'Sesi ujian berakhir. Silakan login ulang.');
        }
      } catch (err) {
        // Network error or timeout - increment counter but don't logout immediately
        invalidSessionFailuresRef.current += 1;
        setSyncStatus('offline');
        // Jika heartbeat gagal sesekali, biarkan retry interval berikutnya.
      }
    };

    void checkSessionState();
    let heartbeatTimeout: number | null = null;
    const scheduleHeartbeat = () => {
      heartbeatTimeout = window.setTimeout(() => {
        if (stopped) return;
        void checkSessionState();
        scheduleHeartbeat();
      }, randomBetweenMs(HEARTBEAT_MIN_MS, HEARTBEAT_MAX_MS));
    };
    scheduleHeartbeat();
    return () => {
      stopped = true;
      if (heartbeatTimeout !== null) window.clearTimeout(heartbeatTimeout);
    };
  }, [handleSessionLogoutSignal, loading, session]);

  const syncToServer = useCallback(async (
    currentAnswers: Answers,
    showStatus = true,
    options: { force?: boolean } = {}
  ) => {
    const s = sessionRef.current;
    if (!s?.examData) return;
    if (submittingRef.current || deadlineHandledRef.current || kickedOutRef.current) return;
    const keys = getExamStorageKeys(s.examData.id, s.userID);
    const force = Boolean(options.force);
    const answerPayload = serializeAnswersForSync(currentAnswers);

    if (!force && !hasUnsyncedChangesRef.current && answerPayload === lastSyncedAnswersRef.current) {
      return;
    }

    if (syncInFlightRef.current && !force) {
      return;
    }

    const markPendingSync = () => {
      hasUnsyncedChangesRef.current = true;
      try {
        localStorage.setItem(keys.pendingSyncKey, JSON.stringify({
          answers: answersRef.current,
          savedAt: new Date().toISOString(),
        }));
      } catch {
        // Abaikan jika localStorage penuh.
      }
    };

    syncInFlightRef.current = true;
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        markPendingSync();
        if (showStatus) setSyncStatus('offline');
        return;
      }

      if (showStatus) setSyncStatus('syncing');
      const res = await fetch('/api/responses/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          examID: s.examData.id,
          token: s.token,
          answers: currentAnswers,
          violationCount: violationsRef.current,
        }),
      });
      let data: Record<string, unknown> | null = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok || !data) {
        if (res.status === 429 || res.status >= 500) {
          throw new Error(`SERVER_BUSY_${res.status}`);
        }
        throw new Error('Sync gagal.');
      }

      const statusText = String(data.status || '');
      if (data.action === 'logout' || statusText === 'session_invalid' || statusText === 'blocked') {
        const didLogout = handleSessionLogoutSignal(data, 'Sesi ujian tidak valid. Silakan login ulang.');
        if (!didLogout) markPendingSync();
        return;
      }

      if (submittingRef.current || kickedOutRef.current) {
        return;
      }

      if (data && (data.forceSubmit === true || data.status === 'expired')) {
        if (!deadlineHandledRef.current) {
          deadlineHandledRef.current = true;
          setTimerStopped(true);
          if (timerRef.current) clearInterval(timerRef.current);
          if (syncRef.current) clearTimeout(syncRef.current);
          if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
          const score = Number(data.score);
          const msg = String(data.message || 'Waktu ujian telah habis. Jawaban tersimpan dikumpulkan otomatis.');
          alert(msg);
          sessionStorage.removeItem(keys.timerKey);
          try {
            localStorage.removeItem(keys.offlineAnswersKey);
            localStorage.removeItem(keys.offlineUiKey);
            localStorage.removeItem(keys.offlineQuestionsKey);
            localStorage.removeItem(keys.pendingSyncKey);
            localStorage.removeItem(keys.violationCountKey);
          } catch { /* abaikan */ }
          const updSession = { ...s, viewResultsOnly: true, showExamResult: true };
          sessionStorage.setItem('ujianSession', JSON.stringify(updSession));
          if (Number.isFinite(score)) {
            sessionStorage.setItem('lastScore', String(score));
          }
          router.replace('/exam/result');
        }
        return;
      }

      if (String(data.status || '') === 'error') {
        throw new Error(String(data.message || 'Sync gagal.'));
      }

      lastServerValidationAtRef.current = Date.now();
      invalidSessionFailuresRef.current = 0;
      lastSyncedAnswersRef.current = answerPayload;
      if (serializeAnswersForSync(answersRef.current) === answerPayload) {
        hasUnsyncedChangesRef.current = false;
        if (syncTimeoutRef.current) {
          clearTimeout(syncTimeoutRef.current);
          syncTimeoutRef.current = null;
        }
      } else {
        hasUnsyncedChangesRef.current = true;
      }

      syncRetryCountRef.current = 0;
      if (syncRetryTimerRef.current) {
        clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
      }

      try {
        localStorage.removeItem(keys.pendingSyncKey);
      } catch {
        // Abaikan.
      }

      if (showStatus) {
        setSyncStatus('saved');
        setTimeout(() => setSyncStatus('idle'), 2000);
      }
    } catch {
      markPendingSync();
      if (showStatus) setSyncStatus('offline');
      if (!submittingRef.current && !kickedOutRef.current && !syncRetryTimerRef.current) {
        const retryAttempt = Math.min(5, syncRetryCountRef.current);
        syncRetryCountRef.current = Math.min(5, retryAttempt + 1);
        const delayMs = Math.min(30_000, 3_000 * 2 ** retryAttempt) + Math.floor(Math.random() * 2_500);
        syncRetryTimerRef.current = setTimeout(() => {
          syncRetryTimerRef.current = null;
          if (!submittingRef.current && !kickedOutRef.current && hasUnsyncedChangesRef.current) {
            void syncToServer(answersRef.current, true);
          }
        }, delayMs);
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, [handleSessionLogoutSignal, router]);

  const scheduleAnswerBatchSync = useCallback(() => {
    if (syncTimeoutRef.current || kickedOutRef.current) return;
    syncTimeoutRef.current = setTimeout(() => {
      syncTimeoutRef.current = null;
      if (!hasUnsyncedChangesRef.current) return;
      void syncToServer(answersRef.current, true);
    }, ANSWER_BATCH_SYNC_DELAY_MS);
  }, [syncToServer]);

  const requestExamFullscreen = useCallback(async () => {
    if (typeof document === 'undefined' || !document.fullscreenEnabled) return;
    if (document.fullscreenElement) return;
    try {
      await document.documentElement.requestFullscreen();
      wasInFullscreenRef.current = true;
      setIsFullscreen(true);
    } catch {
      // Browser dapat menolak requestFullscreen otomatis tanpa gestur pengguna.
    }
  }, []);

  async function reportViolation(params: {
    reasonKey: string;
    eventType: 'VIOLATION_TAB_SWITCH' | 'VIOLATION_OTHER';
    warningMessage: string;
    detailMessage: string;
    throttleMs?: number;
  }) {
    const s = sessionRef.current;
    if (!s?.examData) return;
    if (forceSubmitByViolationRef.current || submittingRef.current || kickedOutRef.current) return;
    if (violationModalOpenRef.current) return;

    const throttleMs = Math.max(800, Number(params.throttleMs || 3000));
    const nowMs = Date.now();
    if (nowMs < violationGraceUntilRef.current) return;
    if ((nowMs - lastGlobalViolationAtRef.current) < 8000) return;
    const lastMs = Number(violationThrottleRef.current[params.reasonKey] || 0);
    if ((nowMs - lastMs) < throttleMs) return;
    violationThrottleRef.current[params.reasonKey] = nowMs;
    lastGlobalViolationAtRef.current = nowMs;

    const nextViolation = violationsRef.current + 1;
    violationsRef.current = nextViolation;
    setViolations(nextViolation);
    try {
      const keys = getExamStorageKeys(s.examData.id, s.userID);
      localStorage.setItem(keys.violationCountKey, String(nextViolation));
    } catch {
      // Abaikan jika storage gagal.
    }

    let serverBlocked = false;
    let effectiveViolation = nextViolation;

    try {
      const res = await fetch('/api/responses/violation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          examID: s.examData.id,
          token: s.token,
          count: nextViolation,
          eventType: params.eventType,
          details: `${params.detailMessage} (pelanggaran ke-${nextViolation})`,
          answers: answersRef.current,
        }),
      });
      const resData = await res.json().catch(() => null) as {
        blocked?: boolean;
        logged?: boolean;
        serverViolationCount?: number;
      } | null;

      if (resData && resData.logged === false && !resData.blocked && Number.isFinite(Number(resData.serverViolationCount))) {
        const synced = Math.max(0, Number(resData.serverViolationCount));
        violationsRef.current = synced;
        setViolations(synced);
        try {
          const keys = getExamStorageKeys(s.examData.id, s.userID);
          if (synced > 0) {
            localStorage.setItem(keys.violationCountKey, String(synced));
          } else {
            localStorage.removeItem(keys.violationCountKey);
          }
        } catch {
          // Abaikan jika storage gagal.
        }
        return;
      }

      if (resData && Number.isFinite(Number(resData.serverViolationCount)) && Number(resData.serverViolationCount) > 0) {
        effectiveViolation = Math.max(nextViolation, Number(resData.serverViolationCount));
        violationsRef.current = effectiveViolation;
        setViolations(effectiveViolation);
        try {
          const keys = getExamStorageKeys(s.examData.id, s.userID);
          localStorage.setItem(keys.violationCountKey, String(effectiveViolation));
        } catch {
          // Abaikan jika storage gagal.
        }
      }
      if (resData?.blocked) {
        serverBlocked = true;
      }
    } catch {
      // Abaikan kegagalan log, hitungan lokal tetap berjalan.
    }

    playWarningSound('warning');
    if (serverBlocked) {
      forceSubmitByViolationRef.current = true;
      forceLogoutToLogin(
        `Batas pelanggaran (${MAX_VIOLATIONS}x) tercapai. Ujian Anda dihentikan oleh sistem dan dilaporkan ke pengawas.`,
        'blocked_curang'
      );
      return;
    }

    if (effectiveViolation >= MAX_VIOLATIONS) {
      forceSubmitByViolationRef.current = true;
      await logAndForceSubmit();
      return;
    }

    violationModalOpenRef.current = true;
    setViolationModal({
      show: true,
      count: effectiveViolation,
      message: params.warningMessage,
    });
  }

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setLoadError('');
      const s = sessionRef.current;
      if (!s?.examData) return;
      const keys = getExamStorageKeys(s.examData.id, s.userID);
      const pending = safeJsonParse<{ answers: Answers } | null>(
        localStorage.getItem(keys.pendingSyncKey),
        null
      );
      if (forceSubmitByViolationRef.current && !submittingRef.current && !kickedOutRef.current) {
        void logAndForceSubmit();
        return;
      }
      if (deadlineMsRef.current !== null && Date.now() >= deadlineMsRef.current && !submittingRef.current && !kickedOutRef.current) {
        void handleAutoSubmit();
        return;
      }
      if (pending?.answers && Object.keys(pending.answers).length > 0) {
        const recoveryAnswers = hasUnsyncedChangesRef.current ? answersRef.current : pending.answers;
        void syncToServer(recoveryAnswers, true, { force: true });
      } else if (hasUnsyncedChangesRef.current) {
        void syncToServer(answersRef.current, true, { force: true });
      } else {
        setSyncStatus('idle');
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
    };

    const handlePageUnloadFlush = () => {
      const s = sessionRef.current;
      if (
        !s?.examData ||
        !hasUnsyncedChangesRef.current ||
        submittingRef.current ||
        deadlineHandledRef.current ||
        kickedOutRef.current
      ) {
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        void fetch('/api/responses/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userID: s.userID,
            examID: s.examData.id,
            token: s.token,
            answers: answersRef.current,
            violationCount: violationsRef.current,
          }),
          keepalive: true,
        }).catch(() => {});
      } catch {
        // Abaikan jika browser menolak keepalive.
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pagehide', handlePageUnloadFlush);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pagehide', handlePageUnloadFlush);
    };
  }, [syncToServer]);

  useEffect(() => {
    if (!session) return;
    let hiddenTimer: NodeJS.Timeout | null = null;
    let blurTimer: NodeJS.Timeout | null = null;
    let fullscreenExitTimer: NodeJS.Timeout | null = null;

    if (typeof document !== 'undefined') {
      const supported = Boolean(document.fullscreenEnabled);
      setFullscreenSupported(supported);
      setIsFullscreen(Boolean(document.fullscreenElement));
      if (document.fullscreenElement) {
        wasInFullscreenRef.current = true;
      }
    }

    const handleVisibility = () => {
      if (document.hidden) {
        if (blurTimer) {
          clearTimeout(blurTimer);
          blurTimer = null;
        }
        if (violationModalOpenRef.current || Date.now() < violationGraceUntilRef.current) return;
        if (hiddenTimer) clearTimeout(hiddenTimer);
        hiddenTimer = setTimeout(() => {
          if (violationModalOpenRef.current || Date.now() < violationGraceUntilRef.current) return;
          void reportViolation({
            reasonKey: 'tab-switch',
            eventType: 'VIOLATION_TAB_SWITCH',
            warningMessage: 'Jangan berpindah tab atau aplikasi saat ujian berlangsung.',
            detailMessage: 'Pindah tab/aplikasi saat ujian.',
            throttleMs: 8000,
          });
        }, EXAM_HIDDEN_VIOLATION_GRACE_MS);
      } else if (hiddenTimer) {
        clearTimeout(hiddenTimer);
        hiddenTimer = null;
      }
    };

    const handleWindowBlur = () => {
      // Jika tab tersembunyi, biarkan visibilitychange yang menangani agar tidak double-count.
      if (document.hidden) return;
      if (submittingRef.current || kickedOutRef.current || forceSubmitByViolationRef.current) return;
      if (violationModalOpenRef.current || Date.now() < violationGraceUntilRef.current) return;
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (violationModalOpenRef.current || Date.now() < violationGraceUntilRef.current) return;
        if (!document.hidden && !document.hasFocus()) {
          void reportViolation({
            reasonKey: 'window-blur',
            eventType: 'VIOLATION_TAB_SWITCH',
            warningMessage: 'Fokus jendela ujian hilang (split-screen / aplikasi lain terdeteksi). Tetap fokus pada layar ujian.',
            detailMessage: 'Fokus jendela ujian hilang (kemungkinan split-screen atau pindah jendela).',
            throttleMs: 8000,
          });
        }
      }, EXAM_BLUR_VIOLATION_GRACE_MS);
    };

    const handleWindowFocus = () => {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
    };

    const handleFullscreenChange = () => {
      const inFs = Boolean(document.fullscreenElement);
      setIsFullscreen(inFs);
      if (inFs) {
        wasInFullscreenRef.current = true;
        if (fullscreenExitTimer) {
          clearTimeout(fullscreenExitTimer);
          fullscreenExitTimer = null;
        }
        return;
      }
      if (
        wasInFullscreenRef.current &&
        !submittingRef.current &&
        !kickedOutRef.current &&
        !forceSubmitByViolationRef.current &&
        !violationModalOpenRef.current &&
        Date.now() >= violationGraceUntilRef.current
      ) {
        if (fullscreenExitTimer) clearTimeout(fullscreenExitTimer);
        fullscreenExitTimer = setTimeout(() => {
          if (
            !document.fullscreenElement &&
            !submittingRef.current &&
            !kickedOutRef.current &&
            !violationModalOpenRef.current &&
            Date.now() >= violationGraceUntilRef.current
          ) {
            void reportViolation({
              reasonKey: 'fullscreen-exit',
              eventType: 'VIOLATION_OTHER',
              warningMessage: 'Anda keluar dari mode layar penuh saat ujian berlangsung.',
              detailMessage: 'Keluar dari mode layar penuh (Fullscreen).',
              throttleMs: 8000,
            });
          }
        }, 2500);
      }
    };

    const handleFirstGestureFullscreen = () => {
      if (fullscreenAttemptedRef.current) return;
      fullscreenAttemptedRef.current = true;
      void requestExamFullscreen();
    };

    const handleNativeLeave = () => {
      if (submittingRef.current || kickedOutRef.current || forceSubmitByViolationRef.current) return;
      void reportViolation({
        reasonKey: 'native-app-leave',
        eventType: 'VIOLATION_TAB_SWITCH',
        warningMessage: 'Anda terdeteksi keluar/menggeser aplikasi Exam Browser saat ujian berlangsung!',
        detailMessage: 'Keluar dari aplikasi Exam Browser (Home / Recent Apps / Force Close).',
        throttleMs: 5000,
      });
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('pointerdown', handleFirstGestureFullscreen, { once: true });
    window.addEventListener('simutu-native-leave', handleNativeLeave);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('pointerdown', handleFirstGestureFullscreen);
      window.removeEventListener('simutu-native-leave', handleNativeLeave);
      if (hiddenTimer) clearTimeout(hiddenTimer);
      if (blurTimer) clearTimeout(blurTimer);
      if (fullscreenExitTimer) clearTimeout(fullscreenExitTimer);
    };
  }, [session, requestExamFullscreen]);

  useEffect(() => {
    if (!session) return;

    const logBehaviorViolation = (reasonKey: string, warningMessage: string, detailMessage: string, throttleMs?: number) => {
      void reportViolation({
        reasonKey,
        eventType: 'VIOLATION_OTHER',
        warningMessage,
        detailMessage,
        throttleMs,
      });
    };

    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      logBehaviorViolation('copy', 'Aksi salin (copy) tidak diizinkan selama ujian.', 'Mencoba melakukan copy.', 2000);
    };
    const onCut = (e: ClipboardEvent) => {
      e.preventDefault();
      logBehaviorViolation('cut', 'Aksi potong (cut) tidak diizinkan selama ujian.', 'Mencoba melakukan cut.', 2000);
    };
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      logBehaviorViolation('paste', 'Aksi tempel (paste) tidak diizinkan selama ujian.', 'Mencoba melakukan paste.', 2000);
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      logBehaviorViolation('context-menu', 'Klik kanan/menu konteks tidak diizinkan saat ujian.', 'Mencoba membuka context menu.', 2500);
    };
    const onDragStart = (e: DragEvent) => {
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = String(e.key || '').toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (key === 'printscreen' || key === 'prtsc') {
        e.preventDefault();
        logBehaviorViolation('printscreen', 'Shortcut screenshot tidak diizinkan saat ujian.', 'Mencoba menggunakan tombol PrintScreen.', 2500);
        return;
      }

      if (ctrlOrMeta && key === 'p') {
        e.preventDefault();
        logBehaviorViolation('print-shortcut', 'Shortcut cetak tidak diizinkan saat ujian.', 'Mencoba membuka dialog print (Ctrl/Cmd+P).', 3000);
        return;
      }

      if (key === 'f12' || (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key))) {
        e.preventDefault();
        logBehaviorViolation('devtools-shortcut', 'Shortcut developer tools tidak diizinkan saat ujian.', 'Mencoba membuka developer tools.', 3000);
      }
    };

    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('dragstart', onDragStart);
    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [session]);

  const setAnswer = useCallback((qid: string, value: unknown) => {
    const updated = { ...answersRef.current, [qid]: value };
    answersRef.current = updated;
    hasUnsyncedChangesRef.current = true;
    setAnswers(updated);
    // Simpan ke localStorage sebagai backup offline
    const s = sessionRef.current;
    if (s?.examData) {
      const keys = getExamStorageKeys(s.examData.id, s.userID);
      try {
        localStorage.setItem(keys.offlineAnswersKey, JSON.stringify(updated));
      } catch { /* storage penuh, abaikan */ }
    }
    scheduleAnswerBatchSync();
  }, [scheduleAnswerBatchSync]);

  function handleSubmit() {
    const unansweredList = questions
      .map((q, idx) => ({ q, idx }))
      .filter(({ q }) => isQuestionUnanswered(q, answersRef.current[q.question_id]));

    if (unansweredList.length > 0) {
      setConfirmModal({
        show: true,
        unansweredCount: unansweredList.length,
        unansweredNums: unansweredList.map(({ idx }) => idx + 1),
        firstUnanswered: unansweredList[0].idx,
      });
      return;
    }

    // Semua sudah dijawab - langsung kumpulkan
    void doSubmit('Completed');
  }

  async function handleAutoSubmit() {
    if (deadlineHandledRef.current || submittingRef.current || kickedOutRef.current) return;
    deadlineHandledRef.current = true;
    // Sebar auto-submit serentak 0-10 detik (aman di dalam grace period 15 detik server)
    // agar 300+ perangkat tidak memukul endpoint submit secara bersamaan di detik yang sama.
    const jitterMs = Math.floor(Math.random() * 10000);
    if (jitterMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
    }
    const ok = await doSubmit(
      'Completed',
      '[Waktu] Waktu ujian habis! Semua jawaban yang sudah Anda isi telah dikumpulkan otomatis.'
    );
    if (!ok) {
      setTimeout(() => {
        deadlineHandledRef.current = false;
      }, 5000);
    }
  }

  async function logAndForceSubmit() {
    await doSubmit(
      'Curang',
      `[Error] Batas pelanggaran (${MAX_VIOLATIONS}x) tercapai. Ujian Anda dikumpulkan dan dilaporkan.`
    );
  }

  async function doSubmit(status: 'Completed' | 'Curang', postSubmitMessage?: string): Promise<boolean> {
    const s = sessionRef.current;
    if (submittingRef.current || kickedOutRef.current || !s?.examData) return false;
    submittingRef.current = true;
    setSubmitting(true);

    const keys = getExamStorageKeys(s.examData.id, s.userID);
    if (syncRef.current) clearTimeout(syncRef.current);
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch('/api/responses/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userID: s.userID,
            examID: s.examData.id,
            token: s.token,
            answers: answersRef.current,
            customStatus: status,
          }),
        });

        if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
          const backoffMs = Math.min(12_000, 1_200 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 1_500);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue;
        }

        const data = await res.json();
        if (data.success) {
          setTimerStopped(true);
          if (timerRef.current) clearInterval(timerRef.current);
          clearExamRecoveryCache(s);
          const updSession = { ...s, viewResultsOnly: true, showExamResult: true };
          sessionStorage.setItem('ujianSession', JSON.stringify(updSession));
          sessionStorage.setItem('lastScore', String(data.score));
          if (postSubmitMessage) alert(postSubmitMessage);
          router.replace('/exam/result');
          return true;
        }

        const code = String(data?.code || '');
        if (code === 'SESSION_INVALID') {
          const didLogout = handleSessionLogoutSignal(
            { reason: 'invalid_session', message: data.message },
            'Sesi ujian tidak valid. Silakan login ulang.'
          );
          if (!didLogout) {
            alert('Verifikasi sesi belum stabil. Jawaban tetap disimpan lokal, silakan coba kumpulkan lagi beberapa saat.');
            submittingRef.current = false;
            setSubmitting(false);
          }
          return false;
        }
        if (code === 'EXAM_ACCESS_BLOCKED') {
          if (timerRef.current) clearInterval(timerRef.current);
          forceLogoutToLogin(String(data.message || 'Akses ujian ditutup karena pelanggaran.'), 'blocked_curang');
          return false;
        }
        alert('Gagal mengumpulkan: ' + String(data.message || 'Terjadi kesalahan.'));
        submittingRef.current = false;
        setSubmitting(false);
        return false;
      } catch {
        if (attempt < maxAttempts) {
          const backoffMs = 1000 * attempt + Math.floor(Math.random() * 600);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          continue;
        }
      }
    }

    hasUnsyncedChangesRef.current = true;
    try {
      localStorage.setItem(keys.pendingSyncKey, JSON.stringify({
        answers: answersRef.current,
        savedAt: new Date().toISOString(),
      }));
    } catch {
      // Abaikan jika storage penuh.
    }
    setSyncStatus('offline');
    alert('Koneksi bermasalah saat mengumpulkan. Jawaban tetap tersimpan lokal; silakan coba kumpulkan lagi saat online.');
    submittingRef.current = false;
    setSubmitting(false);
    return false;
  }

  function toggleFlag(qid: string) {
    setFlagged(f => {
      const nf = new Set(f);
      if (nf.has(qid)) nf.delete(qid); else nf.add(qid);
      return nf;
    });
  }

  useEffect(() => {
    const nextImg = questions[currentIdx + 1]?.image_url;
    if (nextImg && typeof window !== 'undefined') {
      const preloader = new window.Image();
      preloader.src = nextImg;
    }
  }, [currentIdx, questions]);

  useEffect(() => {
    if (!session?.examData) return;
    const keys = getExamStorageKeys(session.examData.id, session.userID);
    try {
      const payload: CachedUiPayload = {
        currentIdx,
        flagged: Array.from(flagged),
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(keys.offlineUiKey, JSON.stringify(payload));
    } catch {
      // Abaikan kegagalan simpan UI recovery.
    }
  }, [session, currentIdx, flagged]);

  useEffect(() => {
    if (questions.length === 0) return;
    setCurrentIdx((prev) => Math.min(prev, Math.max(questions.length - 1, 0)));
  }, [questions.length]);

  function getNavClass(q: Question, idx: number) {
    if (idx === currentIdx) return 'nav-num current';
    if (flagged.has(q.question_id)) return 'nav-num flagged';
    if (answers[q.question_id] !== undefined && answers[q.question_id] !== '') return 'nav-num answered';
    return 'nav-num';
  }

  const answeredCount = useMemo(
    () =>
      questions.filter(
        (item) => answers[item.question_id] !== undefined && answers[item.question_id] !== ''
      ).length,
    [questions, answers]
  );

  // Soal yang belum dijawab (semua soal wajib)
  const unansweredNums = useMemo(
    () =>
      questions
        .map((item, idx) => ({ q: item, idx }))
        .filter(({ q: item }) => isQuestionUnanswered(item, answers[item.question_id]))
        .map(({ idx }) => idx + 1),
    [questions, answers]
  );

  const allAnswered = unansweredNums.length === 0;

  const q = questions[currentIdx];
  const activeTimerKey = session?.examData ? getExamStorageKeys(session.examData.id, session.userID).timerKey : null;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100">
        <div className="text-center p-6 fade-in">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-500 flex items-center justify-center shadow-lg shadow-blue-600/30 text-white text-2xl mx-auto mb-4">
            <i className="fas fa-file-alt" />
          </div>
          <div className="flex items-center justify-center gap-2 text-slate-200 font-semibold text-base mb-1">
            <i className="fas fa-circle-notch fa-spin text-blue-400" />
            <span>Memuat Lembar Ujian...</span>
          </div>
          <p className="text-slate-400 text-xs">Menyiapkan butir soal dan data pengerjaan</p>
        </div>
      </div>
    );
  }

  if (!loading && questions.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 text-center">
          <i className="fas fa-wifi text-3xl text-amber-500 mb-3" />
          <p className="text-slate-700 font-semibold">Soal belum dapat dimuat</p>
          <p className="text-sm text-slate-500 mt-1">
            {loadError || 'Koneksi bermasalah. Coba lagi saat internet stabil.'}
          </p>
          <button
            onClick={() => { setLoading(true); setLoadError(''); setReloadSeq(v => v + 1); }}
            className="mt-4 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-all">
            <i className="fas fa-rotate-right mr-1.5" />
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-slate-50 flex flex-col pb-20 sm:pb-0 relative select-none"
      style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
    >
      <KepsekPostLoginBanner mode="exam" session={session} />
      <DeviceTelemetryReporter
        session={session}
        currentPath="/exam"
        refreshSignal={telemetryRefreshSeq}
        geofenceEnabled={geofenceEnabled}
        onGeofenceUpdate={(gf: GeofenceEvaluation) => {
          if (gf.enabled && gf.blocked) {
            setGeofenceBlockMessage(
              gf.message || 'Lokasi Anda berada di luar area sekolah yang diizinkan.'
            );
          } else {
            setGeofenceBlockMessage('');
          }
        }}
      />
      {geofenceEnabled && geofenceBlockMessage && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-md">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-6 text-center border-2 border-rose-200">
            <div className="w-16 h-16 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-4 text-2xl">
              <i className="fas fa-location-crosshairs" />
            </div>
            <h3 className="text-lg font-extrabold text-slate-800 mb-2 font-heading">
              Verifikasi Lokasi Sekolah Diperlukan
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 mb-5 leading-relaxed">
              {geofenceBlockMessage}
            </p>
            <button
              type="button"
              onClick={() => setTelemetryRefreshSeq((v) => v + 1)}
              className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs sm:text-sm transition-all shadow-md shadow-rose-600/20"
            >
              <i className="fas fa-rotate-right mr-1.5" />
              Periksa Ulang Lokasi GPS
            </button>
          </div>
        </div>
      )}
      <ExamWatermark
        username={session?.username}
        userId={session?.userID}
        enabled={watermarkEnabled}
      />
      <header className="exam-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button onClick={() => setSidebarOpen(v => !v)} className="text-white/85 hover:text-white lg:hidden flex-shrink-0 p-1">
              <i className="fas fa-bars text-lg" />
            </button>
            <div className="min-w-0">
              <h1 className="font-bold text-white font-heading text-sm sm:text-base truncate leading-tight">{session?.examData?.subject}</h1>
              <p className="text-white/75 text-[11px] sm:text-xs truncate">{session?.username}</p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 sm:gap-3 flex-shrink-0">
            <div className="text-xs text-white/60 hidden sm:flex items-center gap-1">
              {syncStatus === 'syncing' && <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>}
              {syncStatus === 'saved' && <><i className="fas fa-check text-green-300" /> Tersimpan</>}
              {syncStatus === 'offline' && <><i className="fas fa-wifi text-amber-300" /> Offline - tersimpan lokal</>}
              {violations > 0 && <><i className="fas fa-exclamation-triangle text-amber-300" /> Pelanggaran {violations}/{MAX_VIOLATIONS}</>}
            </div>
            {fullscreenSupported && !isFullscreen && (
              <button
                type="button"
                onClick={() => { void requestExamFullscreen(); }}
                title="Aktifkan Mode Layar Penuh"
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 border border-amber-300/30 text-xs font-semibold transition-all"
              >
                <i className="fas fa-expand" />
                <span>Layar Penuh</span>
              </button>
            )}
            <ExamCountdownTimer
              active={Boolean(session && !loading)}
              stopped={timerStopped}
              initialSeconds={initialTimeLeft}
              deadlineMsRef={deadlineMsRef}
              timerKey={activeTimerKey}
              syncVersion={timerSyncVersion}
              fiveMinAlertHandledRef={fiveMinAlertHandledRef}
              onFiveMinAlert={handleFiveMinAlert}
              onExpired={() => { void handleAutoSubmit(); }}
            />
            <button
              onClick={handleSubmit}
              disabled={submitting || !allAnswered}
              title={!allAnswered ? `${unansweredNums.length} soal belum dijawab` : 'Kumpulkan jawaban'}
              className={`hidden sm:flex px-3 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all border items-center gap-1.5 flex-shrink-0 ${allAnswered
                  ? 'bg-white/20 hover:bg-white/30 text-white border-white/30'
                  : 'bg-white/10 text-white/40 border-white/20 cursor-not-allowed'
                }`}
            >
              {submitting
                ? <><i className="fas fa-circle-notch fa-spin" /><span className="hidden sm:inline">Mengumpulkan...</span><span className="sm:hidden">Kirim...</span></>
                : allAnswered
                  ? <><i className="fas fa-paper-plane" /><span className="sm:hidden">Kirim</span><span className="hidden sm:inline">Kumpulkan</span></>
                  : <><i className="fas fa-lock" /><span className="sm:hidden">{unansweredNums.length}</span><span className="hidden sm:inline">{unansweredNums.length} belum</span></>
              }
            </button>
          </div>
        </div>
      </header>

      {(restoredFromRecovery || !isOnline || !!loadError) && (
        <div className="bg-amber-50 border-b border-amber-200">
          <div className="max-w-7xl mx-auto px-3 sm:px-4 py-1.5 text-xs text-amber-700 flex flex-wrap items-center gap-2">
            {restoredFromRecovery && (
              <span className="inline-flex items-center gap-1 font-semibold">
                <i className="fas fa-history" />
                Mode pemulihan aktif
              </span>
            )}
            {!isOnline && (
              <span className="inline-flex items-center gap-1">
                <i className="fas fa-wifi" />
                Offline: jawaban disimpan lokal dulu.
              </span>
            )}
            {loadError && (
              <span className="inline-flex items-center gap-1">
                <i className="fas fa-circle-exclamation" />
                {loadError}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Progress bar & Toolbar (non-sticky agar ruang baca soal tetap lega) */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-[180px] max-w-xl">
            <span className="font-bold text-green-600 whitespace-nowrap">{answeredCount}/{questions.length}</span>
            <div className="flex-1 bg-slate-100 rounded-full h-1.5 overflow-hidden">
              <div className="bg-green-500 h-1.5 rounded-full transition-all"
                style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }} />
            </div>
            <button onClick={() => setSidebarOpen(v => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-all whitespace-nowrap flex-shrink-0">
              <i className="fas fa-th text-xs text-blue-500" />
              <span>Daftar Soal</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Font Size Selector */}
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                onClick={() => handleSetFontSize('sm')}
                className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                  fontSize === 'sm' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Ukuran Huruf Kecil"
              >
                A-
              </button>
              <button
                onClick={() => handleSetFontSize('md')}
                className={`px-2 py-0.5 rounded text-xs font-bold transition-all ${
                  fontSize === 'md' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Ukuran Huruf Normal"
              >
                A
              </button>
              <button
                onClick={() => handleSetFontSize('lg')}
                className={`px-2 py-0.5 rounded text-sm font-bold transition-all ${
                  fontSize === 'lg' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Ukuran Huruf Besar"
              >
                A+
              </button>
            </div>

            {/* Scratchpad Button */}
            <button
              onClick={() => setScratchpadOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 font-semibold transition-all"
              title="Buka Lembar Coretan"
            >
              <i className="fas fa-pencil-alt text-amber-600 text-xs" />
              <span className="hidden sm:inline">Coretan</span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-1 max-w-7xl mx-auto w-full px-3 sm:px-4 py-2.5 sm:py-4 gap-3 sm:gap-5">
        <div className="flex-1 min-w-0">
          {q && (
            <div className="question-card p-3.5 sm:p-5 fade-in">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 sm:mb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 uppercase">
                    {q.type === 'PG' ? 'Pilihan Ganda' : q.type === 'PG_KOMPLEKS' ? 'PG Kompleks' : q.type === 'BS' ? 'Benar/Salah' : q.type === 'JODOH' ? 'Menjodohkan' : 'Esai'}
                  </span>
                  {q.is_required && <span className="text-xs text-red-500 font-semibold">*Wajib</span>}
                </div>
                <button
                  onClick={() => toggleFlag(q.question_id)}
                  className={`p-1.5 rounded-lg transition-all ${flagged.has(q.question_id) ? 'text-amber-500 bg-amber-50' : 'text-slate-400 hover:text-amber-500'}`}
                >
                  <i className={`fas fa-flag ${flagged.has(q.question_id) ? '' : 'far'}`} />
                </button>
              </div>
              <div
                className={`question-content question-text whitespace-pre-line text-slate-800 mb-3.5 sm:mb-4 leading-relaxed ${
                  fontSize === 'sm' ? 'text-xs sm:text-sm' : fontSize === 'lg' ? 'text-base sm:text-lg' : 'text-sm sm:text-base'
                }`}
                dangerouslySetInnerHTML={{ __html: q.content }}
              />
              {q.image_url && (
                <div className="mb-3.5 sm:mb-4 relative group">
                  <img
                    src={q.image_url}
                    alt="Gambar soal"
                    loading="lazy"
                    decoding="async"
                    onClick={() => setPreviewImage(q.image_url || null)}
                    className="w-full h-auto max-w-full max-h-[42vh] sm:max-h-[60vh] object-contain rounded-xl border border-slate-200 bg-white cursor-zoom-in hover:shadow-md transition-all"
                  />
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-1"><i className="fas fa-search-plus" /> Klik gambar untuk memperbesar</span>
                  </div>
                </div>
              )}
              <QuestionInput
                q={q}
                answers={answers}
                setAnswer={setAnswer}
                fontSizeClass={fontSize === 'sm' ? 'text-xs sm:text-sm' : fontSize === 'lg' ? 'text-base sm:text-lg' : 'text-sm sm:text-base'}
              />
            </div>
          )}
          <div className="hidden sm:flex gap-2.5 mt-3">
            <button onClick={() => setCurrentIdx(i => Math.max(0, i - 1))} disabled={currentIdx === 0}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-xl border-2 border-slate-200 text-slate-600 text-sm font-semibold hover:border-blue-300 hover:text-blue-600 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
              <i className="fas fa-arrow-left" /> Sebelumnya
            </button>
            <button onClick={() => setCurrentIdx(i => Math.min(questions.length - 1, i + 1))} disabled={currentIdx === questions.length - 1}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-blue-500 text-white text-sm font-semibold hover:bg-blue-600 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
              Selanjutnya <i className="fas fa-arrow-right" />
            </button>
          </div>
        </div>

        <aside className={`${sidebarOpen ? 'fixed inset-0 z-40 flex items-end justify-center sm:items-stretch sm:justify-end' : 'hidden'} lg:block lg:static lg:z-auto lg:w-60 flex-shrink-0`}>
          {sidebarOpen && <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />}
          <div className={`${sidebarOpen ? 'relative w-full sm:w-80 h-[82dvh] sm:max-h-screen overflow-y-auto rounded-t-2xl sm:rounded-2xl' : 'w-full h-fit'} bg-white border border-slate-200 shadow-lg p-3`}>
            <h3 className="font-bold text-slate-700 mb-2 flex items-center gap-2 text-sm font-heading">
              <i className="fas fa-th text-blue-500" /> Navigasi Soal
            </h3>
            <div className="flex flex-wrap gap-2 mb-3 text-[11px] text-slate-500">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500 inline-block" /> Dijawab</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-500 inline-block" /> Ditandai</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-500 inline-block" /> Sekarang</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5 max-h-[42dvh] sm:max-h-none overflow-y-auto pr-1">
              {questions.map((qs, idx) => (
                <button key={qs.question_id} className={getNavClass(qs, idx)}
                  onClick={() => { setCurrentIdx(idx); setSidebarOpen(false); }}>
                  {idx + 1}
                </button>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="flex justify-between"><span>Terjawab:</span><span className="font-bold text-green-600">{answeredCount}</span></div>
              <div className="flex justify-between"><span>Belum:</span><span className="font-bold text-red-500">{questions.length - answeredCount}</span></div>
              <div className="flex justify-between"><span>Ditandai:</span><span className="font-bold text-amber-600">{flagged.size}</span></div>
              <div className="flex justify-between"><span>Pelanggaran:</span><span className="font-bold text-amber-600">{violations}/{MAX_VIOLATIONS}</span></div>
            </div>
            {unansweredNums.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-100">
                <p className="text-xs font-semibold text-red-500 mb-1.5 flex items-center gap-1">
                  <i className="fas fa-exclamation-circle" /> Belum dijawab:
                </p>
                <div className="flex flex-wrap gap-1">
                  {unansweredNums.slice(0, 10).map(n => (
                    <button key={n} onClick={() => { setCurrentIdx(n - 1); setSidebarOpen(false); }}
                      className="w-7 h-7 rounded bg-red-100 text-red-600 text-xs font-bold hover:bg-red-200 transition-all">
                      {n}
                    </button>
                  ))}
                  {unansweredNums.length > 10 && (
                    <span className="text-xs text-red-400 self-center">+{unansweredNums.length - 10} lagi</span>
                  )}
                </div>
              </div>
            )}
            <div className="mt-3 pt-3 border-t border-slate-100 text-xs flex items-center gap-1.5 text-slate-400">
              {syncStatus === 'syncing' && <><i className="fas fa-circle-notch fa-spin text-blue-400" /><span className="text-blue-500">Menyimpan jawaban...</span></>}
              {syncStatus === 'saved' && <><i className="fas fa-check-circle text-green-500" /><span className="text-green-600">Jawaban tersimpan</span></>}
              {syncStatus === 'offline' && <><i className="fas fa-wifi text-amber-500" /><span className="text-amber-600">Offline: menunggu sinkronisasi</span></>}
              {syncStatus === 'idle' && <><i className="fas fa-shield-alt text-slate-300" /><span>Auto-save aktif</span></>}
            </div>
          </div>
        </aside>
      </div>

      {/* Modal Coretan / Scratchpad */}
      {scratchpadOpen && (
        <ScratchpadModal onClose={() => setScratchpadOpen(false)} />
      )}

      {/* Modal Zoom Gambar Soal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm fade-in"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-2.5 shadow-2xl flex flex-col items-center"
            onClick={e => e.stopPropagation()}
          >
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-slate-900/70 text-white hover:bg-slate-900 flex items-center justify-center transition-all z-10"
              title="Tutup Preview"
            >
              <i className="fas fa-times" />
            </button>
            <img
              src={previewImage}
              alt="Preview Gambar Soal"
              className="max-w-full max-h-[80vh] object-contain rounded-xl"
            />
            <p className="text-xs text-slate-500 mt-2">Klik area luar atau tombol silang untuk menutup.</p>
          </div>
        </div>
      )}

      {/* Modal Peringatan Sisa Waktu 5 Menit */}
      {showFiveMinAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-6 text-center border border-amber-200">
            <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-4 text-2xl animate-bounce">
              <i className="fas fa-hourglass-half" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2 font-heading">
              Waktu Ujian Tinggal 5 Menit!
            </h3>
            <p className="text-xs text-slate-600 mb-5 leading-relaxed">
              Sisa waktu pengerjaan Anda tersisa <strong>5 menit</strong> lagi. Periksa kembali jawaban Anda dan pastikan seluruh nomor sudah terjawab.
            </p>
            <button
              onClick={() => setShowFiveMinAlert(false)}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-semibold text-xs transition-all shadow-md shadow-amber-500/20"
            >
              Saya Mengerti, Lanjutkan
            </button>
          </div>
        </div>
      )}

      {/* Modal konfirmasi soal belum dijawab */}
      {confirmModal.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}>
          <div className="bg-slate-800 rounded-3xl shadow-2xl w-full max-w-sm p-8 text-center fade-in">
            <div className="flex justify-center mb-5">
              <div className="w-20 h-20 rounded-full flex items-center justify-center"
                style={{ background: 'rgba(220,38,38,0.2)' }}>
                <div className="w-14 h-14 rounded-full bg-red-600 flex items-center justify-center">
                  <i className="fas fa-exclamation-triangle text-white text-2xl" />
                </div>
              </div>
            </div>
            <h2 className="text-xl font-bold text-white mb-3">
              Ada {confirmModal.unansweredCount} Soal Belum Dijawab
            </h2>
            <p className="text-slate-400 text-sm mb-4 leading-relaxed">
              Anda masih memiliki soal yang belum terjawab.<br />
              Yakin ingin mengakhiri ujian?
            </p>
            <div className="bg-slate-700/50 rounded-2xl p-3 mb-6">
              <p className="text-xs text-slate-400 mb-2">Nomor soal belum dijawab:</p>
              <div className="flex flex-wrap gap-1.5 justify-center">
                {confirmModal.unansweredNums.slice(0, 15).map(n => (
                  <button key={n}
                    onClick={() => { setConfirmModal(m => ({ ...m, show: false })); setCurrentIdx(n - 1); }}
                    className="w-8 h-8 rounded-lg bg-red-500/20 text-red-400 text-xs font-bold hover:bg-red-500/40 transition-all border border-red-500/30">
                    {n}
                  </button>
                ))}
                {confirmModal.unansweredNums.length > 15 && (
                  <span className="text-xs text-slate-400 self-center">+{confirmModal.unansweredNums.length - 15} lagi</span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-2">Klik nomor untuk ke soal tersebut</p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => { setConfirmModal(m => ({ ...m, show: false })); setCurrentIdx(confirmModal.firstUnanswered); }}
                className="flex-1 py-3 rounded-2xl font-semibold text-sm transition-all"
                style={{ background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.8)' }}>
                Batal
              </button>
              <button
                onClick={() => { setConfirmModal(m => ({ ...m, show: false })); void doSubmit('Completed'); }}
                className="flex-1 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm transition-all">
                Ya, Akhiri
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal peringatan pelanggaran anti-curang */}
      {violationModal.show && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-6 text-center border-2 border-rose-200">
            <div className="w-16 h-16 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-4 text-2xl">
              <i className="fas fa-shield-exclamation" />
            </div>
            <span className="inline-block px-3 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold mb-2">
              Pelanggaran {violationModal.count} / {MAX_VIOLATIONS}
            </span>
            <h3 className="text-lg font-bold text-slate-800 mb-2 font-heading">
              Peringatan Pengawasan Ujian
            </h3>
            <p className="text-xs text-slate-600 mb-4 leading-relaxed">
              {violationModal.message}
            </p>
            <p className="text-[11px] text-rose-600 font-semibold mb-5">
              Jika mencapai {MAX_VIOLATIONS} pelanggaran, ujian akan dihentikan otomatis dan akun dikunci.
            </p>
            <button
              onClick={() => {
                violationGraceUntilRef.current = Date.now() + 4000;
                violationModalOpenRef.current = false;
                setViolationModal((prev) => ({ ...prev, show: false }));
                if (fullscreenSupported && !document.fullscreenElement) {
                  void requestExamFullscreen();
                }
              }}
              className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition-all shadow-md shadow-rose-600/20"
            >
              {fullscreenSupported && !isFullscreen ? 'Kembali ke Layar Penuh & Lanjutkan' : 'Saya Mengerti, Lanjutkan Ujian'}
            </button>
          </div>
        </div>
      )}

      {/* Mobile action bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 sm:hidden border-t border-slate-200 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80">
        <div className="max-w-7xl mx-auto px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
          <div className="grid grid-cols-4 gap-2">
            <button
              onClick={() => setCurrentIdx(i => Math.max(0, i - 1))}
              disabled={currentIdx === 0}
              className="h-10 rounded-xl border-2 border-slate-200 text-slate-600 text-xs font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <i className="fas fa-arrow-left mr-1" />
              Prev
            </button>
            <button
              onClick={() => setSidebarOpen(true)}
              className="h-10 rounded-xl border-2 border-slate-200 text-slate-600 text-xs font-semibold"
            >
              <i className="fas fa-th mr-1" />
              Soal
            </button>
            <button
              onClick={() => setCurrentIdx(i => Math.min(questions.length - 1, i + 1))}
              disabled={currentIdx === questions.length - 1}
              className="h-10 rounded-xl border-2 border-blue-200 text-blue-700 text-xs font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
            >
              Next
              <i className="fas fa-arrow-right ml-1" />
            </button>
            <button
              onClick={handleSubmit}
              disabled={submitting || !allAnswered}
              className={`h-10 rounded-xl text-xs font-semibold text-white ${
                allAnswered ? 'bg-blue-600 active:bg-blue-700' : 'bg-slate-300 cursor-not-allowed'
              }`}
            >
              {submitting ? (
                <><i className="fas fa-circle-notch fa-spin mr-1" />Kirim</>
              ) : allAnswered ? (
                <><i className="fas fa-paper-plane mr-1" />Kirim</>
              ) : (
                <><i className="fas fa-lock mr-1" />{unansweredNums.length}</>
              )}
            </button>
          </div>
        </div>
      </div>

    </div>
  );
}

function ScratchpadModal({ onClose }: { onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [color, setColor] = useState('#1e293b');
  const [isEraser, setIsEraser] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * (window.devicePixelRatio || 1);
    canvas.height = rect.height * (window.devicePixelRatio || 1);
    ctx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  const getPos = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    if ('touches' in e && e.touches.length > 0) {
      return {
        x: e.touches[0].clientX - rect.left,
        y: e.touches[0].clientY - rect.top,
      };
    }
    const mouse = e as React.MouseEvent<HTMLCanvasElement>;
    return {
      x: mouse.clientX - rect.left,
      y: mouse.clientY - rect.top,
    };
  };

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = isEraser ? '#ffffff' : color;
    ctx.lineWidth = isEraser ? 24 : 3;
    setIsDrawing(true);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-xs fade-in">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col h-[78vh] sm:h-[82vh] overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between px-3 sm:px-4 py-2.5 sm:py-3 border-b border-slate-100 bg-slate-50">
          <div className="flex items-center gap-2">
            <i className="fas fa-pencil-alt text-amber-500" />
            <h3 className="font-bold text-slate-800 text-sm sm:text-base font-heading">Coretan / Scratchpad</h3>
          </div>
          <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
            <button
              onClick={() => { setIsEraser(false); setColor('#1e293b'); }}
              className={`w-6 h-6 rounded-full border-2 ${!isEraser && color === '#1e293b' ? 'ring-2 ring-blue-500 scale-110' : ''}`}
              style={{ background: '#1e293b' }}
              title="Hitam"
            />
            <button
              onClick={() => { setIsEraser(false); setColor('#297bbf'); }}
              className={`w-6 h-6 rounded-full border-2 ${!isEraser && color === '#297bbf' ? 'ring-2 ring-blue-500 scale-110' : ''}`}
              style={{ background: '#297bbf' }}
              title="Biru"
            />
            <button
              onClick={() => { setIsEraser(false); setColor('#dc2626'); }}
              className={`w-6 h-6 rounded-full border-2 ${!isEraser && color === '#dc2626' ? 'ring-2 ring-blue-500 scale-110' : ''}`}
              style={{ background: '#dc2626' }}
              title="Merah"
            />
            <button
              onClick={() => setIsEraser(true)}
              className={`px-2 py-1 text-xs font-semibold rounded-lg border transition-all ${isEraser ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
              title="Penghapus"
            >
              <i className="fas fa-eraser mr-1" /> Hapus
            </button>
            <button
              onClick={clearCanvas}
              className="px-2 py-1 text-xs font-semibold rounded-lg border border-red-200 text-red-600 hover:bg-red-50 transition-all"
              title="Bersihkan Semua"
            >
              <i className="fas fa-trash mr-1" /> Reset
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 ml-1"
            >
              <i className="fas fa-times text-base" />
            </button>
          </div>
        </div>
        <div className="flex-1 relative bg-white touch-none cursor-crosshair">
          <canvas
            ref={canvasRef}
            onMouseDown={startDrawing}
            onMouseMove={draw}
            onMouseUp={stopDrawing}
            onMouseLeave={stopDrawing}
            onTouchStart={startDrawing}
            onTouchMove={draw}
            onTouchEnd={stopDrawing}
            className="w-full h-full block"
          />
        </div>
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>Gunakan jari atau mouse untuk berhitung/mencoret.</span>
          <button
            onClick={onClose}
            className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

const OPTION_PREFIX_PATTERNS: RegExp[] = [
  // Contoh: "A. ...", "A)...", "(A) ..."
  /^(\s*)(?:\([A-Za-z]\)|[A-Za-z][\.\):])(?:\s|&nbsp;|\u00A0)*/i,
  // Contoh: "<p>A. ...</p>", "<strong>A.</strong> ..."
  /^(\s*(?:<[^>]+>\s*)+)(?:\([A-Za-z]\)|[A-Za-z][\.\):])(?:\s|&nbsp;|\u00A0)*/i,
];

function stripOptionPrefixForDisplay(optionHtml: string): string {
  let cleaned = optionHtml;

  for (const pattern of OPTION_PREFIX_PATTERNS) {
    const next = cleaned.replace(pattern, '$1');
    if (next !== cleaned) {
      cleaned = next;
      break;
    }
  }

  // Bersihkan tag kosong sisa wrapper label, misal <strong></strong>
  cleaned = cleaned.replace(/<(strong|b|span|font)[^>]*>\s*<\/\1>/gi, '');
  return cleaned;
}

const QuestionInput = memo(function QuestionInput({ q, answers, setAnswer, fontSizeClass = 'text-sm sm:text-base' }: {
  q: Question;
  answers: Answers;
  setAnswer: (id: string, v: unknown) => void;
  fontSizeClass?: string;
}) {
  const opts = Array.isArray(q.options) ? q.options as unknown[] : [];

  if (q.type === 'PG') {
    return (
      <div className="space-y-3">
        {opts.map((opt, i) => {
          const text = String(opt);
          const displayText = stripOptionPrefixForDisplay(text);
          const isChecked = answers[q.question_id] === text;
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input type="radio" name={q.question_id} value={text} checked={isChecked}
                onChange={() => setAnswer(q.question_id, text)} className="sr-only" />
              <div className="custom-radio"><div className="custom-radio-dot" /></div>
              <span className={`question-content ${fontSizeClass}`} dangerouslySetInnerHTML={{ __html: displayText }} />
            </label>
          );
        })}
      </div>
    );
  }

  if (q.type === 'PG_KOMPLEKS') {
    const selected: string[] = Array.isArray(answers[q.question_id]) ? answers[q.question_id] as string[] : [];
    const kurang = selected.length < 2;
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs text-slate-500 italic">*Pilih minimal 2 jawaban yang benar</p>
          {kurang && selected.length > 0 && (
            <span className="text-xs font-semibold text-amber-600 flex items-center gap-1">
              <i className="fas fa-exclamation-circle" /> Belum memenuhi minimal 2 jawaban
            </span>
          )}
          {!kurang && (
            <span className="text-xs font-semibold text-green-600 flex items-center gap-1">
              <i className="fas fa-check-circle" /> {selected.length} dipilih
            </span>
          )}
        </div>
        {opts.map((opt, i) => {
          const text = String(opt);
          const displayText = stripOptionPrefixForDisplay(text);
          const isChecked = selected.includes(text);
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input type="checkbox" checked={isChecked} className="sr-only"
                onChange={() => {
                  if (isChecked) {
                    // Boleh uncheck kapanpun
                    const next = selected.filter(x => x !== text);
                    setAnswer(q.question_id, next);
                  } else {
                    // Centang baru - selalu boleh, tapi tandai jika kurang dari 2
                    const next = [...selected, text];
                    setAnswer(q.question_id, next);
                  }
                }} />
              <div className="custom-radio rounded-md"><div className="custom-radio-dot rounded-sm" /></div>
              <span className={`question-content ${fontSizeClass}`} dangerouslySetInnerHTML={{ __html: displayText }} />
            </label>
          );
        })}
        {kurang && selected.length > 0 && (
          <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2 text-xs text-amber-700">
            <i className="fas fa-info-circle flex-shrink-0" />
            Soal ini membutuhkan minimal 2 jawaban. Periksa kembali apakah ada jawaban lain yang benar.
          </div>
        )}
        {selected.length === 0 && (
          <div className="mt-2 p-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-2 text-xs text-blue-700">
            <i className="fas fa-info-circle flex-shrink-0" />
            Pilih minimal 2 jawaban yang benar untuk soal ini.
          </div>
        )}
      </div>
    );
  }

  if (q.type === 'BS') {
    const bsAnswers = (answers[q.question_id] as Record<string, string>) || {};
    return (
      <div className="space-y-3">
        {opts.map((stmt, i) => {
          const stmtText = stripOptionPrefixForDisplay(String(stmt));
          return (
          <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-slate-50 rounded-xl border border-slate-200">
            <div className={`flex-1 question-content ${fontSizeClass}`} dangerouslySetInnerHTML={{ __html: stmtText }} />
            <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto sm:flex-shrink-0">
              {['Benar', 'Salah'].map(val => (
                <button key={val}
                  onClick={() => setAnswer(q.question_id, { ...bsAnswers, [i]: val })}
                  className={`px-3 sm:px-4 py-2 rounded-lg text-sm font-semibold border-2 transition-all w-full sm:w-auto ${bsAnswers[i] === val
                    ? val === 'Benar' ? 'bg-green-500 border-green-500 text-white' : 'bg-red-500 border-red-500 text-white'
                    : 'border-slate-200 text-slate-600 hover:border-blue-300'
                    }`}>{val}
                </button>
              ))}
            </div>
          </div>
        )})}
      </div>
    );
  }

  if (q.type === 'JODOH') {
    const pairs = opts as Array<{ q: string; a: string }>;
    const jodohAns = (answers[q.question_id] as Record<string, string>) || {};
    const allAnswers = [...new Set(pairs.map(p => p.a))].sort();

    // Kumpulkan jawaban yang sudah dipilih oleh pasangan LAIN
    const usedAnswers = Object.entries(jodohAns)
      .filter(([key]) => key !== '') // semua pasangan
      .map(([, val]) => val)
      .filter(Boolean);

    return (
      <div className="space-y-3">
        <p className="text-xs text-slate-500 italic mb-1">
          *Pasangkan setiap item dengan jawaban yang tepat - setiap jawaban hanya bisa dipilih sekali
        </p>
        {pairs.map((pair, i) => {
          const currentVal = jodohAns[pair.q] || '';
          // Jawaban yang sudah dipakai pasangan LAIN (bukan pasangan ini sendiri)
          const usedByOthers = Object.entries(jodohAns)
            .filter(([key, val]) => key !== pair.q && val)
            .map(([, val]) => val);

          return (
            <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
              {/* Kolom pertanyaan */}
              <div className={`w-full sm:flex-1 p-3 bg-blue-50 rounded-xl border border-blue-100 font-medium text-blue-800 ${fontSizeClass}`}>
                {pair.q}
              </div>
              <i className="fas fa-arrow-right text-slate-400 hidden sm:block flex-shrink-0" />
              {/* Dropdown jawaban - filter yang sudah dipakai pasangan lain */}
              <select
                value={currentVal}
                onChange={e => setAnswer(q.question_id, { ...jodohAns, [pair.q]: e.target.value })}
                className={`w-full sm:flex-1 input-modern ${fontSizeClass} ${currentVal ? 'border-green-300 bg-green-50' : ''}`}>
                <option value="">-- Pilih jawaban --</option>
                {allAnswers.map(a => (
                  <option
                    key={a}
                    value={a}
                    disabled={usedByOthers.includes(a)}
                    style={{ color: usedByOthers.includes(a) ? '#94a3b8' : undefined }}
                  >
                    {usedByOthers.includes(a) ? `✓ ${a} (sudah dipilih)` : a}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        {/* Progress pasangan */}
        <div className="flex items-center justify-between mt-1 text-xs text-slate-400">
          <span>{Object.values(jodohAns).filter(Boolean).length} / {pairs.length} pasangan dijodohkan</span>
          {Object.values(jodohAns).filter(Boolean).length === pairs.length && (
            <span className="text-green-600 font-semibold flex items-center gap-1">
              <i className="fas fa-check-circle" /> Semua terjodohkan
            </span>
          )}
        </div>
      </div>
    );
  }

  if (q.type === 'Esai') {
    return (
      <textarea value={String(answers[q.question_id] || '')}
        onChange={e => setAnswer(q.question_id, e.target.value)}
        rows={6} placeholder="Tuliskan jawaban Anda di sini..."
        className={`w-full p-3 sm:p-4 border-2 border-slate-200 rounded-xl resize-y focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all ${fontSizeClass}`}
        style={{ userSelect: 'text' }} />
    );
  }

  return null;
});
