'use client';

import { useEffect, useState } from 'react';

export default function GetStartedClock() {
  const [timeStr, setTimeStr] = useState<string>('');
  const [dateStr, setDateStr] = useState<string>('');

  useEffect(() => {
    function updateClock() {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
          timeZone: 'Asia/Jakarta',
        }) + ' WIB'
      );
      setDateStr(
        now.toLocaleDateString('id-ID', {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          timeZone: 'Asia/Jakarta',
        })
      );
    }

    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="flex flex-col items-end text-right" suppressHydrationWarning>
      <span className="text-[10px] sm:text-xs font-semibold text-slate-200 sm:text-slate-300 leading-tight">
        {dateStr || '...'}
      </span>
      <span className="text-[11px] sm:text-xs font-mono font-bold text-cyan-400 leading-tight">
        {timeStr || '...'}
      </span>
    </div>
  );
}
