'use client';

import { useEffect, useState } from 'react';

interface ExamScheduleCountdownProps {
  nextStartIso?: string | null;
  nextSubject?: string | null;
  activeCount?: number;
  variant?: 'hero-dark' | 'dashboard-banner' | 'dashboard-light';
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatRemainingParts(totalSeconds: number): {
  days: number;
  hours: string;
  minutes: string;
  seconds: string;
} {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return {
    days,
    hours: pad2(hours),
    minutes: pad2(minutes),
    seconds: pad2(seconds),
  };
}

export default function ExamScheduleCountdown({
  nextStartIso,
  nextSubject,
  activeCount = 0,
  variant = 'hero-dark',
}: ExamScheduleCountdownProps) {
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  if (nowMs === null) return null;

  const targetMs = nextStartIso ? Date.parse(nextStartIso) : Number.NaN;
  const hasValidTarget = Number.isFinite(targetMs);
  const remainingSeconds = hasValidTarget
    ? Math.max(0, Math.floor((targetMs - nowMs) / 1000))
    : null;

  const isOngoingNow =
    activeCount > 0 || (hasValidTarget && remainingSeconds !== null && remainingSeconds <= 0);

  if (variant === 'dashboard-light') {
    if (remainingSeconds === null || remainingSeconds <= 0) {
      return null;
    }
    const parts = formatRemainingParts(remainingSeconds);
    return (
      <div
        className="inline-flex items-center gap-1.5 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 text-[11px] text-amber-800 flex-shrink-0"
        title={nextSubject ? `Jadwal terdekat: ${nextSubject}` : 'Hitung mundur jadwal ujian terdekat'}
      >
        <i className="fas fa-hourglass-half text-amber-600 text-[10px]" />
        <span className="font-medium hidden sm:inline">
          {nextSubject ? `Berikutnya (${nextSubject}):` : 'Mulai dalam:'}
        </span>
        <span className="font-mono font-bold text-amber-950 tracking-tight tabular-nums">
          {parts.days > 0
            ? `${parts.days}h ${parts.hours}j ${parts.minutes}m ${parts.seconds}d`
            : `${parts.hours}:${parts.minutes}:${parts.seconds}`}
        </span>
      </div>
    );
  }

  if (variant === 'dashboard-banner') {
    if (remainingSeconds === null || remainingSeconds <= 0) {
      return null;
    }
    const parts = formatRemainingParts(remainingSeconds);
    return (
      <div
        className="inline-flex items-center gap-1.5 bg-amber-400/20 border border-amber-300/40 rounded-lg px-2.5 py-1 text-[11px] text-amber-100 flex-shrink-0"
        title={nextSubject ? `Jadwal terdekat: ${nextSubject}` : 'Hitung mundur jadwal ujian terdekat'}
      >
        <i className="fas fa-hourglass-half text-amber-300 text-[10px] animate-pulse" />
        <span className="font-medium hidden sm:inline">Mulai dalam:</span>
        <span className="font-mono font-bold text-white tracking-tight">
          {parts.days > 0
            ? `${parts.days}h ${parts.hours}j ${parts.minutes}m ${parts.seconds}d`
            : `${parts.hours}:${parts.minutes}:${parts.seconds}`}
        </span>
      </div>
    );
  }

  // variant === 'hero-dark' (Halaman Get Started)
  if (remainingSeconds !== null && remainingSeconds > 0) {
    const parts = formatRemainingParts(remainingSeconds);
    return (
      <div className="inline-flex flex-wrap items-center justify-center gap-1.5 px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-cyan-500/15 text-cyan-200 border border-cyan-400/30 backdrop-blur-sm shadow-sm max-w-full">
        <i className="fas fa-hourglass-half text-[10px] sm:text-xs text-cyan-300 animate-pulse flex-shrink-0" />
        <span className="text-cyan-200/90">
          {nextSubject ? `Menuju ${nextSubject}:` : 'Menuju Pelaksanaan Ujian:'}
        </span>
        <span className="font-mono font-extrabold text-white tracking-tight bg-slate-900/70 px-2 py-0.5 rounded-md border border-cyan-400/25">
          {parts.days > 0
            ? `${parts.days} Hari ${parts.hours}:${parts.minutes}:${parts.seconds}`
            : `${parts.hours}:${parts.minutes}:${parts.seconds}`}
        </span>
      </div>
    );
  }

  if (isOngoingNow) {
    return (
      <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-[11px] sm:text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 backdrop-blur-sm shadow-sm max-w-full">
        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />
        <span className="truncate">
          {activeCount > 1
            ? `${activeCount} Jadwal Ujian Sedang Berlangsung`
            : 'Ujian Sedang Berlangsung'}
        </span>
      </div>
    );
  }

  return null;
}
