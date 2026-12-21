'use client';

import { useState, useEffect, useRef, memo, type MutableRefObject } from 'react';

export function formatTime(secs: number) {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ExamCountdownTimer = memo(function ExamCountdownTimer({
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
