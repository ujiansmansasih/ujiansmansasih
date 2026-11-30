'use client';
// src/components/session-auto-logout.tsx
// Menjalankan auto-logout otomatis apabila user non-staf (Siswa) yang sedang login
// keluar dari tampilan aplikasi >= 15 detik tanpa melakukan logout secara sempurna.
// Pengecualian:
// 1. Role Super Admin, Admin, Kepala Sekolah, dan Guru tidak terkena aturan 15 detik,
//    namun tetap otomatis logout apabila browser ditutup tanpa logout.
// 2. Selama siswa berada di halaman pengerjaan ujian (/exam) dan masih berada di
//    dalam jadwal ujian aktif, keluar tab/aplikasi ditangani oleh sistem kecurangan ujian.

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

const AUTO_LOGOUT_AFTER_HIDDEN_MS = 15_000;
const EXAM_SCHEDULE_GRACE_MS = 15_000;
const STAFF_BROWSER_RESTORE_GRACE_MS = 10_000;
const HIDDEN_AT_STORAGE_KEY = 'simutu_hidden_at_ms';
const PAGEHIDE_AT_STORAGE_KEY = 'simutu_pagehide_at_ms';
const USER_VISIBLE_STATE_PREFIX = 'simutu_user_visible_state_';
const ACTIVE_TAB_HB_INTERVAL_MS = 3_000;
const ACTIVE_TAB_HB_VALID_MS = 6_000;
const AUTO_LOGOUT_EVENT_PREFIX = 'simutu_auto_logout_event_';
const PAUSE_CHANGE_EVENT = 'simutu:auto-logout-pause-change';

let activePauseCount = 0;

function isAutoLogoutPaused(): boolean {
  return activePauseCount > 0;
}

/**
 * Menjeda auto-logout 15 detik sementara saat komponen tertentu aktif
 * (misalnya modal input/impor soal ketika guru menyalin teks/gambar dari luar aplikasi).
 */
export function useAutoLogoutPause(paused: boolean): void {
  useEffect(() => {
    if (!paused || typeof window === 'undefined') return;
    activePauseCount += 1;
    window.dispatchEvent(new CustomEvent(PAUSE_CHANGE_EVENT));
    return () => {
      activePauseCount = Math.max(0, activePauseCount - 1);
      window.dispatchEvent(new CustomEvent(PAUSE_CHANGE_EVENT));
    };
  }, [paused]);
}

type StoredExamData = {
  id?: string;
  startDate?: string;
  endDate?: string;
  deadlineIso?: string;
  clockOffsetMs?: number;
};

type StoredAuthSession = {
  userID: string;
  token: string;
  role?: string;
  viewResultsOnly?: boolean;
  examData?: StoredExamData | null;
};

type UserVisibleStatePayload = {
  activeTabId: string | null;
  lastActiveAt: number;
};

type LogoutReason = 'auto_logout' | 'browser_closed';

type AutoLogoutBroadcastPayload = {
  at: number;
  token: string;
  reason?: LogoutReason;
};

type ExamScheduleProtection = {
  active: boolean;
  endsAtMs: number | null;
};

function isStaffRole(role: string | undefined): boolean {
  return (
    role === 'Admin' ||
    role === 'Super Admin' ||
    role === 'Kepala Sekolah' ||
    role === 'Guru'
  );
}

function isExamExecutionPath(pathname: string | null | undefined): boolean {
  const clean = String(pathname || '').trim();
  if (!clean) return false;
  return clean === '/exam' || (clean.startsWith('/exam/') && !clean.startsWith('/exam/result'));
}

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Math.random().toString(36).slice(2)}-${Date.now()}`;
}

function readStoredSession(): StoredAuthSession | null {
  try {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession> | null;
    const userID = String(parsed?.userID || '').trim();
    const token = String(parsed?.token || '').trim();
    if (!userID || !token) return null;
    return {
      userID,
      token,
      role: typeof parsed?.role === 'string' ? parsed.role : undefined,
      viewResultsOnly: Boolean(parsed?.viewResultsOnly),
      examData: parsed?.examData || null,
    };
  } catch {
    return null;
  }
}

function readTimestamp(key: string): number | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeTimestamp(key: string, ms: number): void {
  try {
    sessionStorage.setItem(key, String(ms));
  } catch {
    // Abaikan kegagalan akses sessionStorage.
  }
}

function clearTimingStorage(): void {
  try {
    sessionStorage.removeItem(HIDDEN_AT_STORAGE_KEY);
    sessionStorage.removeItem(PAGEHIDE_AT_STORAGE_KEY);
  } catch {
    // Abaikan kegagalan akses sessionStorage.
  }
}

function readUserVisibleState(userID: string): UserVisibleStatePayload | null {
  try {
    const raw = localStorage.getItem(`${USER_VISIBLE_STATE_PREFIX}${userID}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserVisibleStatePayload> | null;
    const lastActiveAt = Number(parsed?.lastActiveAt || 0);
    if (!Number.isFinite(lastActiveAt) || lastActiveAt <= 0) return null;
    const activeTabId = typeof parsed?.activeTabId === 'string' && parsed.activeTabId
      ? parsed.activeTabId
      : null;
    return { activeTabId, lastActiveAt };
  } catch {
    return null;
  }
}

function getExamScheduleProtection(
  pathname: string | null | undefined,
  session: StoredAuthSession | null,
  localNowMs: number
): ExamScheduleProtection {
  if (!session || !isExamExecutionPath(pathname)) {
    return { active: false, endsAtMs: null };
  }
  if (session.role !== 'Siswa' || session.viewResultsOnly || !session.examData?.id) {
    return { active: false, endsAtMs: null };
  }

  const clockOffset = Number(session.examData.clockOffsetMs);
  const effectiveNowMs = Number.isFinite(clockOffset) ? localNowMs + clockOffset : localNowMs;
  const startMs = Date.parse(String(session.examData.startDate || ''));
  const endMs = Date.parse(String(session.examData.endDate || ''));
  const deadlineMs = Date.parse(String(session.examData.deadlineIso || ''));

  const toLocalBoundary = (serverMs: number): number =>
    Number.isFinite(clockOffset) ? serverMs - clockOffset : serverMs;

  if (Number.isFinite(startMs) && effectiveNowMs < startMs) {
    return { active: false, endsAtMs: null };
  }

  if (Number.isFinite(endMs)) {
    const endsAtServerMs = endMs + EXAM_SCHEDULE_GRACE_MS;
    return {
      active: effectiveNowMs <= endsAtServerMs,
      endsAtMs: toLocalBoundary(endsAtServerMs),
    };
  }

  if (Number.isFinite(deadlineMs)) {
    const endsAtServerMs = deadlineMs + EXAM_SCHEDULE_GRACE_MS;
    return {
      active: effectiveNowMs <= endsAtServerMs,
      endsAtMs: toLocalBoundary(endsAtServerMs),
    };
  }

  const timerKey = `exam_timer_${session.examData.id}_${session.userID}`;
  const remainingSec = readTimestamp(timerKey);
  if (remainingSec !== null && remainingSec > 0) {
    return {
      active: true,
      endsAtMs: localNowMs + remainingSec * 1000 + EXAM_SCHEDULE_GRACE_MS,
    };
  }

  return { active: false, endsAtMs: null };
}

function evaluateIdleExitStatus(
  pathname: string | null | undefined,
  session: StoredAuthSession,
  tabId: string,
  leftAt: number,
  now: number
): { shouldLogoutNow: boolean; otherTabCurrentlyVisible: boolean; nextWaitMs: number } {
  const protection = getExamScheduleProtection(pathname, session, now);
  const shared = readUserVisibleState(session.userID);
  const otherTabCurrentlyVisible =
    shared !== null &&
    shared.activeTabId !== null &&
    shared.activeTabId !== tabId &&
    now - shared.lastActiveAt < ACTIVE_TAB_HB_VALID_MS;

  const baseLeftAt =
    shared !== null && shared.activeTabId !== tabId
      ? Math.max(leftAt, shared.lastActiveAt)
      : leftAt;

  // Bila jadwal ujian berakhir saat tab ditinggalkan, hitung 15 detik sejak akhir jadwal.
  const effectiveIdleStartAt =
    protection.endsAtMs !== null
      ? Math.max(baseLeftAt, protection.endsAtMs)
      : baseLeftAt;

  const shouldLogoutNow =
    !protection.active &&
    !otherTabCurrentlyVisible &&
    now - effectiveIdleStartAt >= AUTO_LOGOUT_AFTER_HIDDEN_MS;

  const nextWaitMs = otherTabCurrentlyVisible
    ? ACTIVE_TAB_HB_INTERVAL_MS
    : Math.max(250, Math.min((effectiveIdleStartAt + AUTO_LOGOUT_AFTER_HIDDEN_MS) - now, 3_600_000));

  return { shouldLogoutNow, otherTabCurrentlyVisible, nextWaitMs };
}

export default function SessionAutoLogoutGuard() {
  const pathname = usePathname();
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [logoutReason, setLogoutReason] = useState<LogoutReason>('auto_logout');

  const checkOnRouteRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const tabId = createTabId();
    let hiddenAt: number | null = null;
    let timerId: number | null = null;
    let loggingOut = false;

    const clearPendingTimer = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    const markTabHiddenInSharedState = (userID: string, nowMs: number) => {
      try {
        const key = `${USER_VISIBLE_STATE_PREFIX}${userID}`;
        const existing = readUserVisibleState(userID);
        if (existing && existing.activeTabId && existing.activeTabId !== tabId) {
          return;
        }
        const payload: UserVisibleStatePayload = {
          activeTabId: null,
          lastActiveAt: nowMs,
        };
        localStorage.setItem(key, JSON.stringify(payload));
      } catch {
        // Abaikan error akses localStorage.
      }
    };

    const markTabVisibleInSharedState = (userID: string, nowMs: number) => {
      try {
        const key = `${USER_VISIBLE_STATE_PREFIX}${userID}`;
        const payload: UserVisibleStatePayload = {
          activeTabId: tabId,
          lastActiveAt: nowMs,
        };
        localStorage.setItem(key, JSON.stringify(payload));
      } catch {
        // Abaikan error akses localStorage.
      }
    };

    const executeAutoLogout = async (
      source: 'timeout_or_resume' | 'cross_tab' = 'timeout_or_resume',
      reason: LogoutReason = 'auto_logout'
    ) => {
      if (loggingOut) return;
      if (reason !== 'browser_closed' && isAutoLogoutPaused()) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      const activeSession = readStoredSession();
      if (!activeSession) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      if (reason !== 'browser_closed' && isStaffRole(activeSession.role)) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      const protection = getExamScheduleProtection(window.location.pathname, activeSession, Date.now());
      if (protection.active) {
        return;
      }

      loggingOut = true;
      setLogoutReason(reason);
      setIsRedirecting(true);
      clearPendingTimer();
      clearTimingStorage();

      try {
        localStorage.removeItem(`${USER_VISIBLE_STATE_PREFIX}${activeSession.userID}`);
      } catch {
        // Abaikan error akses localStorage.
      }

      if (source !== 'cross_tab') {
        try {
          const broadcast: AutoLogoutBroadcastPayload = {
            at: Date.now(),
            token: activeSession.token,
            reason,
          };
          localStorage.setItem(
            `${AUTO_LOGOUT_EVENT_PREFIX}${activeSession.userID}`,
            JSON.stringify(broadcast)
          );
        } catch {
          // Abaikan error broadcast antar-tab.
        }
      }

      try {
        sessionStorage.clear();
      } catch {
        // Abaikan kegagalan bersihkan sessionStorage.
      }

      if (source !== 'cross_tab') {
        const payload = JSON.stringify({
          userID: activeSession.userID,
          token: activeSession.token,
        });

        let sentByFetch = false;
        try {
          const logoutReq = fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
          });
          sentByFetch = true;
          await Promise.race([
            logoutReq.catch(() => undefined),
            new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
          ]);
        } catch {
          // Fallback ke sendBeacon di bawah bila fetch melempar error sinkron.
        }

        if (!sentByFetch && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          try {
            navigator.sendBeacon('/api/auth/logout', new Blob([payload], { type: 'application/json' }));
          } catch {
            // Abaikan error beacon.
          }
        }
      }

      window.location.replace(`/login?reason=${reason}`);
    };

    const scheduleOrTriggerIfHidden = (initialHiddenAt?: number | null) => {
      if (loggingOut) return;
      if (isAutoLogoutPaused()) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      const activeSession = readStoredSession();
      if (!activeSession || isStaffRole(activeSession.role)) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      const now = Date.now();
      const storedHiddenAt = readTimestamp(HIDDEN_AT_STORAGE_KEY);
      const effectiveHiddenAt = initialHiddenAt ?? hiddenAt ?? storedHiddenAt ?? now;
      hiddenAt = effectiveHiddenAt;
      writeTimestamp(HIDDEN_AT_STORAGE_KEY, effectiveHiddenAt);

      const { shouldLogoutNow, nextWaitMs } = evaluateIdleExitStatus(
        window.location.pathname,
        activeSession,
        tabId,
        effectiveHiddenAt,
        now
      );

      if (shouldLogoutNow) {
        void executeAutoLogout('timeout_or_resume');
        return;
      }

      clearPendingTimer();
      timerId = window.setTimeout(() => {
        timerId = null;
        if (document.hidden) {
          scheduleOrTriggerIfHidden();
        }
      }, nextWaitMs);
    };

    const checkReturnAndMaybeLogout = () => {
      if (loggingOut) return;

      const activeSession = readStoredSession();
      if (!activeSession) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      const now = Date.now();
      if (isStaffRole(activeSession.role)) {
        const storedPageHideAt = readTimestamp(PAGEHIDE_AT_STORAGE_KEY);
        if (storedPageHideAt !== null && now - storedPageHideAt >= STAFF_BROWSER_RESTORE_GRACE_MS) {
          void executeAutoLogout('timeout_or_resume', 'browser_closed');
          return;
        }
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        if (!document.hidden) {
          markTabVisibleInSharedState(activeSession.userID, now);
        }
        return;
      }

      if (isAutoLogoutPaused()) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      const storedHiddenAt = readTimestamp(HIDDEN_AT_STORAGE_KEY);
      const storedPageHideAt = readTimestamp(PAGEHIDE_AT_STORAGE_KEY);
      const candidates = [hiddenAt, storedHiddenAt, storedPageHideAt].filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
      );

      if (candidates.length === 0) {
        if (document.hidden) {
          markTabHiddenInSharedState(activeSession.userID, now);
          scheduleOrTriggerIfHidden(now);
        } else {
          markTabVisibleInSharedState(activeSession.userID, now);
        }
        return;
      }

      const leftAt = Math.min(...candidates);
      const { shouldLogoutNow } = evaluateIdleExitStatus(
        window.location.pathname,
        activeSession,
        tabId,
        leftAt,
        now
      );

      if (shouldLogoutNow) {
        void executeAutoLogout('timeout_or_resume');
        return;
      }

      if (!document.hidden) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        markTabVisibleInSharedState(activeSession.userID, now);
      } else {
        markTabHiddenInSharedState(activeSession.userID, now);
        scheduleOrTriggerIfHidden(leftAt);
      }
    };

    checkOnRouteRef.current = checkReturnAndMaybeLogout;
    checkReturnAndMaybeLogout();

    const onVisibilityChange = () => {
      const activeSession = readStoredSession();
      if (!activeSession) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      if (isStaffRole(activeSession.role)) {
        const now = Date.now();
        if (document.hidden) {
          markTabHiddenInSharedState(activeSession.userID, now);
        } else {
          markTabVisibleInSharedState(activeSession.userID, now);
        }
        return;
      }

      if (isAutoLogoutPaused()) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
        return;
      }

      if (document.hidden) {
        const now = Date.now();
        markTabHiddenInSharedState(activeSession.userID, now);
        scheduleOrTriggerIfHidden(now);
      } else {
        checkReturnAndMaybeLogout();
      }
    };

    const onPageHide = (e: PageTransitionEvent) => {
      const activeSession = readStoredSession();
      if (!activeSession) return;
      const now = Date.now();
      markTabHiddenInSharedState(activeSession.userID, now);

      if (isStaffRole(activeSession.role)) {
        if (!e.persisted) {
          writeTimestamp(PAGEHIDE_AT_STORAGE_KEY, now);
        }
        return;
      }

      if (isAutoLogoutPaused()) return;
      writeTimestamp(PAGEHIDE_AT_STORAGE_KEY, now);
      if (hiddenAt === null) {
        hiddenAt = now;
        writeTimestamp(HIDDEN_AT_STORAGE_KEY, now);
      }
    };

    const onPageShowOrFocus = (e?: Event) => {
      if (e && 'persisted' in e && (e as PageTransitionEvent).persisted) {
        const activeSession = readStoredSession();
        if (activeSession && isStaffRole(activeSession.role)) {
          clearTimingStorage();
        }
      }
      checkReturnAndMaybeLogout();
    };

    const onStorage = (e: StorageEvent) => {
      const activeSession = readStoredSession();
      if (!activeSession || !e.key || !e.newValue) return;
      if (e.key === `${AUTO_LOGOUT_EVENT_PREFIX}${activeSession.userID}`) {
        try {
          const parsed = JSON.parse(e.newValue) as Partial<AutoLogoutBroadcastPayload> | null;
          if (parsed?.token && parsed.token === activeSession.token) {
            const reason: LogoutReason = parsed.reason === 'browser_closed' ? 'browser_closed' : 'auto_logout';
            void executeAutoLogout('cross_tab', reason);
          }
        } catch {
          // Abaikan payload broadcast rusak.
        }
      }
    };

    const onPauseChange = () => {
      if (isAutoLogoutPaused()) {
        hiddenAt = null;
        clearPendingTimer();
        clearTimingStorage();
      } else {
        checkReturnAndMaybeLogout();
      }
    };

    const hbInterval = window.setInterval(() => {
      if (loggingOut || document.hidden) return;
      const activeSession = readStoredSession();
      if (!activeSession) return;
      markTabVisibleInSharedState(activeSession.userID, Date.now());
    }, ACTIVE_TAB_HB_INTERVAL_MS);

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShowOrFocus);
    window.addEventListener('focus', onPageShowOrFocus);
    window.addEventListener('storage', onStorage);
    window.addEventListener(PAUSE_CHANGE_EVENT, onPauseChange);

    return () => {
      checkOnRouteRef.current = null;
      clearPendingTimer();
      window.clearInterval(hbInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShowOrFocus);
      window.removeEventListener('focus', onPageShowOrFocus);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(PAUSE_CHANGE_EVENT, onPauseChange);
    };
  }, []);

  useEffect(() => {
    checkOnRouteRef.current?.();
  }, [pathname]);

  if (!isRedirecting) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-6 text-center text-white"
      role="status"
      aria-live="assertive"
    >
      <div className="max-w-sm w-full bg-slate-900 border border-white/15 rounded-2xl p-6 shadow-2xl space-y-3">
        <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
          <i className="fas fa-sign-out-alt text-lg" />
        </div>
        <h2 className="text-base font-bold font-heading">Sesi Diakhiri Otomatis</h2>
        <p className="text-xs text-slate-300 leading-relaxed">
          {logoutReason === 'browser_closed'
            ? 'Browser sebelumnya ditutup tanpa logout. Mengalihkan ke halaman login...'
            : 'Anda meninggalkan tampilan aplikasi lebih dari 15 detik. Mengalihkan ke halaman login...'}
        </p>
      </div>
    </div>
  );
}
