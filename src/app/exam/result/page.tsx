'use client';
// src/app/exam/result/page.tsx — Halaman Hasil Ujian Siswa

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SessionUser } from '@/types';

export default function ResultPage() {
  const router = useRouter();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(true);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) { router.replace('/login'); return; }
    const s: SessionUser = JSON.parse(raw);
    setSession(s);
    setShowResult(s.showExamResult !== false);

    const sc = sessionStorage.getItem('lastScore');
    if (sc !== null) setScore(parseInt(sc));
  }, [router]);

  function handleLogout() {
    if (!session) return;
    fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID }),
    });
    sessionStorage.clear();
    router.replace('/login');
  }

  const getScoreColor = (s: number) => {
    if (s >= 80) return 'text-green-600';
    if (s >= 60) return 'text-blue-600';
    if (s >= 40) return 'text-amber-600';
    return 'text-red-600';
  };

  const getScoreLabel = (s: number) => {
    if (s >= 80) return { text: 'Luar Biasa!', icon: 'fa-trophy', color: 'bg-yellow-50 border-yellow-200 text-yellow-700' };
    if (s >= 60) return { text: 'Bagus!', icon: 'fa-thumbs-up', color: 'bg-blue-50 border-blue-200 text-blue-700' };
    if (s >= 40) return { text: 'Cukup', icon: 'fa-star-half-stroke', color: 'bg-amber-50 border-amber-200 text-amber-700' };
    return { text: 'Perlu Belajar Lebih', icon: 'fa-book-open', color: 'bg-red-50 border-red-200 text-red-700' };
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 p-4">
      <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-md w-full text-center fade-in">
        {/* Confetti icon */}
        <div className="text-6xl mb-4">🎉</div>

        <h1 className="text-2xl font-bold text-slate-800 font-heading mb-1">Ujian Selesai!</h1>
        <p className="text-slate-500 mb-6">
          {session?.examData?.subject} — {session?.username}
        </p>

        {showResult && score !== null ? (
          <>
            {/* Score circle */}
            <div className="flex justify-center mb-4">
              <div className="relative w-40 h-40">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
                  <circle cx="60" cy="60" r="50" fill="none" stroke="#f1f5f9" strokeWidth="10" />
                  <circle
                    cx="60" cy="60" r="50" fill="none"
                    stroke={score >= 60 ? '#22c55e' : '#ef4444'}
                    strokeWidth="10"
                    strokeDasharray={`${(score / 100) * 314} 314`}
                    strokeLinecap="round"
                    style={{ transition: 'stroke-dasharray 1s ease-in-out' }}
                  />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center flex-col">
                  <span className={`text-4xl font-bold font-heading ${getScoreColor(score)}`}>{score}</span>
                  <span className="text-xs text-slate-400 font-medium">dari 100</span>
                </div>
              </div>
            </div>

            {/* Label */}
            {score !== null && (
              <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl border font-semibold text-sm mb-6 ${getScoreLabel(score).color}`}>
                <i className={`fas ${getScoreLabel(score).icon}`} />
                {getScoreLabel(score).text}
              </div>
            )}
          </>
        ) : (
          <div className="py-8 text-center">
            <i className="fas fa-check-circle text-6xl text-green-500 mb-4 block" />
            <p className="text-slate-600">Jawaban Anda telah berhasil dikumpulkan.</p>
            <p className="text-slate-400 text-sm mt-1">Hasil akan diumumkan oleh guru.</p>
          </div>
        )}

        {/* Info */}
        <div className="bg-slate-50 rounded-2xl p-4 mb-6 text-left space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Peserta</span>
            <span className="font-semibold text-slate-700">{session?.username}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Mata Pelajaran</span>
            <span className="font-semibold text-slate-700">{session?.examData?.subject}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">Status</span>
            <span className="font-semibold text-green-600 flex items-center gap-1">
              <i className="fas fa-check-circle" /> Selesai
            </span>
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="w-full btn-primary py-3 rounded-xl flex items-center justify-center gap-2"
        >
          <i className="fas fa-sign-out-alt" />
          Keluar
        </button>
      </div>
    </div>
  );
}
