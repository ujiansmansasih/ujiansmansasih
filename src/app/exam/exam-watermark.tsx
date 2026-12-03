'use client';
// src/app/exam/exam-watermark.tsx
import React, { memo } from 'react';

interface ExamWatermarkProps {
  username?: string;
  userId?: string;
  enabled?: boolean;
}

export const ExamWatermark = memo(function ExamWatermark({
  username = '',
  userId = '',
  enabled = true,
}: ExamWatermarkProps) {
  if (!enabled) return null;

  const displayUser = username || userId || 'Peserta Ujian';
  const displayId = userId ? ` (${userId})` : '';
  const displayText = `${displayUser}${displayId}`;
  const now = new Date();
  const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-20 select-none overflow-hidden"
      style={{
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <svg
        className="w-full h-full"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="simutu-exam-watermark-pattern"
            width="340"
            height="210"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-24)"
          >
            <text
              x="20"
              y="60"
              fill="#0f172a"
              fillOpacity="0.075"
              fontSize="12"
              fontWeight="700"
              fontFamily="sans-serif"
              letterSpacing="0.5px"
            >
              {displayText}
            </text>
            <text
              x="20"
              y="82"
              fill="#0f172a"
              fillOpacity="0.055"
              fontSize="10"
              fontWeight="600"
              fontFamily="sans-serif"
              letterSpacing="0.8px"
            >
              SIMUTU SECURE • {dateStr}
            </text>

            <text
              x="190"
              y="160"
              fill="#0f172a"
              fillOpacity="0.075"
              fontSize="12"
              fontWeight="700"
              fontFamily="sans-serif"
              letterSpacing="0.5px"
            >
              {displayText}
            </text>
            <text
              x="190"
              y="182"
              fill="#0f172a"
              fillOpacity="0.055"
              fontSize="10"
              fontWeight="600"
              fontFamily="sans-serif"
              letterSpacing="0.8px"
            >
              SIMUTU SECURE • {dateStr}
            </text>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#simutu-exam-watermark-pattern)" />
      </svg>
    </div>
  );
});

export default ExamWatermark;
