'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampDurationSeconds,
  DEFAULT_KEPSEK_AVATAR_URL,
  getKepsekMessageSeenKey,
  getTargetShortLabel,
  type PublicKepsekMessageItem,
} from '@/lib/kepsek-message';

interface KepsekMessageOverlayProps {
  messages: PublicKepsekMessageItem[];
  context?: 'get-started' | 'dashboard' | 'exam' | 'preview';
  recordSeenInSession?: boolean;
  onAllDismissed?: () => void;
}

export default function KepsekMessageOverlay({
  messages,
  context = 'get-started',
  recordSeenInSession = true,
  onAllDismissed,
}: KepsekMessageOverlayProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [entered, setEntered] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [closedAll, setClosedAll] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);

  const dismissCalledRef = useRef(false);

  const safeMessages = useMemo(
    () => (Array.isArray(messages) ? messages.filter((m) => Boolean(m?.message)) : []),
    [messages]
  );

  const messagesSignature = useMemo(
    () =>
      safeMessages
        .map((m) => `${m.id}:${m.updatedAt}:${m.activatedAt || ''}:${m.photoUrl}`)
        .join('|'),
    [safeMessages]
  );

  const currentMsg = safeMessages[activeIndex] || null;
  const durationMs = currentMsg
    ? clampDurationSeconds(currentMsg.durationSeconds) * 1000
    : 0;

  const markSeen = useCallback(
    (item: PublicKepsekMessageItem | null) => {
      if (!recordSeenInSession || !item || typeof window === 'undefined') return;
      try {
        sessionStorage.setItem(getKepsekMessageSeenKey(item), '1');
      } catch {
        // Abaikan error sessionStorage
      }
    },
    [recordSeenInSession]
  );

  const finishAll = useCallback(() => {
    setExiting(true);
    window.setTimeout(() => {
      setClosedAll(true);
      if (!dismissCalledRef.current) {
        dismissCalledRef.current = true;
        onAllDismissed?.();
      }
    }, 450);
  }, [onAllDismissed]);

  const handleClose = useCallback(() => {
    if (currentMsg) markSeen(currentMsg);
    finishAll();
  }, [currentMsg, finishAll, markSeen]);

  const handleNextOrFinish = useCallback(() => {
    if (currentMsg) markSeen(currentMsg);
    if (activeIndex + 1 < safeMessages.length) {
      setImgError(false);
      setActiveIndex((idx) => idx + 1);
    } else {
      finishAll();
    }
  }, [activeIndex, currentMsg, finishAll, markSeen, safeMessages.length]);

  useEffect(() => {
    setActiveIndex(0);
    setClosedAll(false);
    setExiting(false);
    setEntered(false);
    setImgError(false);
    dismissCalledRef.current = false;
  }, [messagesSignature]);

  useEffect(() => {
    if (!currentMsg || closedAll) return;

    markSeen(currentMsg);
    setRemainingMs(durationMs);

    const enterFrame = window.requestAnimationFrame(() => {
      setEntered(true);
    });

    const startedAt = Date.now();
    const tickInterval = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const left = Math.max(0, durationMs - elapsed);
      setRemainingMs(left);
    }, 80);

    const autoTimer = window.setTimeout(() => {
      handleNextOrFinish();
    }, durationMs);

    return () => {
      window.cancelAnimationFrame(enterFrame);
      window.clearInterval(tickInterval);
      window.clearTimeout(autoTimer);
    };
  }, [currentMsg, closedAll, durationMs, handleNextOrFinish, markSeen]);

  if (!currentMsg || closedAll) {
    return null;
  }

  const remainingSec = Math.max(1, Math.ceil((remainingMs || durationMs) / 1000));
  const progressPct =
    durationMs > 0 ? Math.max(0, Math.min(100, (remainingMs / durationMs) * 100)) : 0;

  const isCompactExam = context === 'exam';
  const displayPhotoUrl = currentMsg.photoUrl || DEFAULT_KEPSEK_AVATAR_URL;
  const showPhoto = Boolean(displayPhotoUrl) && !imgError;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 z-[70] pointer-events-none w-[calc(100%-1.25rem)] sm:w-[calc(100%-2rem)] ${
        isCompactExam ? 'top-14 sm:top-16 max-w-lg' : 'top-4 sm:top-6 max-w-xl'
      }`}
    >
      <div
        className={`pointer-events-auto relative overflow-hidden rounded-3xl border border-cyan-400/45 bg-[#091224]/[0.97] text-white shadow-[0_24px_64px_-12px_rgba(2,6,23,0.88),0_0_0_1px_rgba(34,211,238,0.18)] backdrop-blur-md transition-all duration-500 ease-out ${
          entered && !exiting
            ? 'opacity-100 translate-y-0 scale-100'
            : 'opacity-0 -translate-y-4 scale-95'
        }`}
      >
        {/* Garis aksen atas & aura halus hanya di sisi avatar agar area teks tetap bersih dan kontras tinggi */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-14 -left-14 w-44 h-44 rounded-full bg-cyan-500/15 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-cyan-400/70 via-blue-400/90 to-emerald-400/70"
        />

        <div className="relative p-4 sm:p-5 flex items-start gap-3.5 sm:gap-4">
          {/* Bingkai Foto Wajah Asli / Avatar Kepala Sekolah */}
          <div className="relative flex-shrink-0 pt-0.5">
            <div className="absolute -inset-1 rounded-2xl bg-gradient-to-br from-cyan-400/55 via-blue-500/35 to-emerald-400/55 blur-[3px] opacity-80" />
            <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden bg-slate-900 ring-2 ring-cyan-200/45 shadow-xl flex items-center justify-center">
              {showPhoto ? (
                <img
                  src={displayPhotoUrl}
                  alt={currentMsg.senderName || 'Foto Kepala Sekolah'}
                  className="w-full h-full object-cover object-top"
                  onError={() => setImgError(true)}
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-blue-700/60 via-slate-800 to-cyan-700/50 flex items-center justify-center text-cyan-200">
                  <i className="fas fa-user-tie text-2xl sm:text-3xl" />
                </div>
              )}
            </div>
            <span
              title="Pesan Resmi Terverifikasi"
              className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-400 text-slate-950 flex items-center justify-center ring-2 ring-[#091224] shadow-md"
            >
              <i className="fas fa-check text-[10px] font-black" />
            </span>
          </div>

          {/* Konten Pesan Berkontras Tinggi */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold uppercase tracking-wider bg-cyan-400/20 text-cyan-100 border border-cyan-300/40">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>{currentMsg.senderTitle || 'Kepala Sekolah'}</span>
                </span>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-slate-800 text-slate-100 border border-white/20 truncate max-w-[175px]">
                  {getTargetShortLabel(currentMsg.targetType)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label="Tutup pesan Kepala Sekolah"
                title="Tutup"
                className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-100 hover:text-white border border-white/15 flex items-center justify-center transition-colors flex-shrink-0"
              >
                <i className="fas fa-times text-xs" />
              </button>
            </div>

            {currentMsg.title && (
              <h3 className="text-sm sm:text-base font-extrabold text-cyan-200 font-heading leading-snug mb-2">
                {currentMsg.title}
              </h3>
            )}

            <div className="rounded-2xl bg-slate-900/95 border border-white/15 px-3.5 py-2.5 shadow-inner">
              <p className="text-[13.5px] sm:text-[15px] font-medium leading-[1.6] text-white antialiased whitespace-pre-line break-words">
                {currentMsg.message}
              </p>
            </div>

            <div className="mt-2.5 pt-2 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <i className="fas fa-signature text-cyan-300 text-[11px]" />
                <span className="font-bold text-white truncate">
                  {currentMsg.senderName || 'Kepala Sekolah'}
                </span>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                {safeMessages.length > 1 && (
                  <div className="inline-flex items-center gap-1 bg-slate-800 rounded-full px-1.5 py-0.5 border border-white/20">
                    <button
                      type="button"
                      onClick={() => {
                        setImgError(false);
                        setActiveIndex((idx) => (idx - 1 + safeMessages.length) % safeMessages.length);
                      }}
                      className="w-4 h-4 rounded-full hover:bg-white/15 flex items-center justify-center text-[10px]"
                      aria-label="Pesan sebelumnya"
                    >
                      <i className="fas fa-chevron-left" />
                    </button>
                    <span className="text-[10.5px] font-bold tabular-nums px-0.5 text-white">
                      {activeIndex + 1}/{safeMessages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setImgError(false);
                        setActiveIndex((idx) => (idx + 1) % safeMessages.length);
                      }}
                      className="w-4 h-4 rounded-full hover:bg-white/15 flex items-center justify-center text-[10px]"
                      aria-label="Pesan berikutnya"
                    >
                      <i className="fas fa-chevron-right" />
                    </button>
                  </div>
                )}

                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-cyan-500/20 text-cyan-100 border border-cyan-300/35 tabular-nums">
                  <i className="fas fa-hourglass-half text-[9px] text-cyan-300" />
                  <span>{remainingSec} dtk</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Progress Bar Auto-Hide */}
        <div className="h-1.5 w-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-cyan-400 via-blue-400 to-emerald-400 transition-[width] duration-100 ease-linear"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
