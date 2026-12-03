'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampDurationSeconds,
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
  }, [safeMessages]);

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
  const showPhoto = Boolean(currentMsg.photoUrl) && !imgError;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 z-[70] pointer-events-none w-[calc(100%-1.25rem)] sm:w-[calc(100%-2rem)] ${
        isCompactExam ? 'top-14 sm:top-16 max-w-lg' : 'top-4 sm:top-6 max-w-xl'
      }`}
    >
      <div
        className={`pointer-events-auto relative overflow-hidden rounded-3xl border border-cyan-300/35 bg-slate-950/92 text-white shadow-[0_24px_60px_-15px_rgba(6,182,212,0.42),0_14px_34px_-12px_rgba(15,23,42,0.85)] backdrop-blur-2xl transition-all duration-500 ease-out ${
          entered && !exiting
            ? 'opacity-100 translate-y-0 scale-100'
            : 'opacity-0 -translate-y-4 scale-95'
        }`}
      >
        {/* Aura dekoratif modern */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -left-16 w-48 h-48 rounded-full bg-cyan-500/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -right-12 w-48 h-48 rounded-full bg-blue-600/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-cyan-300/80 to-transparent"
        />

        <div className="relative p-3.5 sm:p-4 flex items-start gap-3.5 sm:gap-4">
          {/* Bingkai Foto Wajah Asli Kepala Sekolah */}
          <div className="relative flex-shrink-0">
            <div className="absolute -inset-1 rounded-2xl bg-gradient-to-br from-cyan-400/60 via-blue-500/40 to-emerald-400/60 blur-[3px] opacity-80" />
            <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden bg-slate-900 ring-2 ring-white/25 shadow-xl flex items-center justify-center">
              {showPhoto ? (
                <img
                  src={currentMsg.photoUrl}
                  alt={currentMsg.senderName || 'Foto Kepala Sekolah'}
                  className="w-full h-full object-cover object-top"
                  onError={() => setImgError(true)}
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-blue-600/40 via-slate-800 to-cyan-700/40 flex items-center justify-center text-cyan-200">
                  <i className="fas fa-user-tie text-2xl sm:text-3xl" />
                </div>
              )}
            </div>
            <span
              title="Pesan Resmi Terverifikasi"
              className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 flex items-center justify-center ring-2 ring-slate-950 shadow-md"
            >
              <i className="fas fa-check text-[10px] font-black" />
            </span>
          </div>

          {/* Konten Pesan */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2 mb-1">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-cyan-400/15 text-cyan-200 border border-cyan-400/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>{currentMsg.senderTitle || 'Kepala Sekolah'}</span>
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/10 text-slate-200 border border-white/15 truncate max-w-[165px]">
                  {getTargetShortLabel(currentMsg.targetType)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label="Tutup pesan Kepala Sekolah"
                title="Tutup"
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white flex items-center justify-center transition-colors flex-shrink-0"
              >
                <i className="fas fa-times text-xs" />
              </button>
            </div>

            {currentMsg.title && (
              <h3 className="text-xs sm:text-sm font-extrabold text-white font-heading leading-snug mb-1 truncate">
                {currentMsg.title}
              </h3>
            )}

            <p className="text-xs sm:text-[13.5px] leading-relaxed text-slate-100/95 whitespace-pre-line break-words">
              {currentMsg.message}
            </p>

            <div className="mt-2.5 pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0 text-slate-300">
                <i className="fas fa-signature text-cyan-300 text-[10px]" />
                <span className="font-semibold text-white truncate">
                  {currentMsg.senderName || 'Kepala Sekolah'}
                </span>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                {safeMessages.length > 1 && (
                  <div className="inline-flex items-center gap-1 bg-white/10 rounded-full px-1.5 py-0.5 border border-white/10">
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
                    <span className="text-[10px] font-bold tabular-nums px-0.5">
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

                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-200/90 tabular-nums">
                  <i className="fas fa-hourglass-half text-[9px]" />
                  <span>{remainingSec} dtk</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Progress Bar Auto-Hide */}
        <div className="h-1 w-full bg-white/10 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-cyan-400 via-blue-400 to-emerald-400 transition-[width] duration-100 ease-linear"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
