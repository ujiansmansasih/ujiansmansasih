'use client';
// src/app/exam/result/page.tsx

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SessionUser } from '@/types';
import { getPredikat } from '@/lib/scoring';

export default function ResultPage() {
  const router = useRouter();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(true);
  // Step: 'nilai' = tampilkan nilai, 'konfirmasi' = konfirmasi jawaban tersimpan
  const [step, setStep] = useState<'nilai' | 'konfirmasi'>('nilai');

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) { router.replace('/login'); return; }
    const s: SessionUser = JSON.parse(raw);
    setSession(s);
    setShowResult(s.showExamResult !== false);
    const sc = sessionStorage.getItem('lastScore');
    if (sc !== null) setScore(parseInt(sc));
  }, [router]);

  async function handleLogout() {
    if (!session) return;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userID: session.userID }),
      });
    } finally {
      sessionStorage.clear();
      router.replace('/login');
    }
  }

  const predikat = score !== null ? getPredikat(score) : null;
  const strokeColor = predikat ? predikat.color : '#94a3b8';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 p-4">

      {/* ── STEP 1: Tampilkan Nilai ── */}
      {step === 'nilai' && (
        <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-md w-full text-center fade-in">

          <div className="text-6xl mb-4">🎉</div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading mb-1">Ujian Selesai!</h1>
          <p className="text-slate-500 mb-6">
            {session?.examData?.subject} — {session?.username}
          </p>

          {showResult && score !== null ? (
            <>
              {/* Lingkaran nilai */}
              <div className="flex justify-center mb-4">
                <div className="relative w-40 h-40">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
                    <circle cx="60" cy="60" r="50" fill="none" stroke="#f1f5f9" strokeWidth="10" />
                    <circle
                      cx="60" cy="60" r="50" fill="none"
                      stroke={strokeColor}
                      strokeWidth="10"
                      strokeDasharray={`${(score / 100) * 314} 314`}
                      strokeLinecap="round"
                      style={{ transition: 'stroke-dasharray 1s ease-in-out' }}
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center flex-col">
                    <span className="text-4xl font-bold font-heading" style={{ color: strokeColor }}>
                      {score}
                    </span>
                    <span className="text-xs text-slate-400 font-medium">dari 100</span>
                  </div>
                </div>
              </div>

              {/* Predikat */}
              {predikat && (
                <div
                  className="inline-flex flex-col items-center gap-1 px-6 py-3 rounded-xl border-2 font-semibold text-sm mb-6 w-full"
                  style={{ borderColor: predikat.border, background: predikat.bg, color: predikat.color }}
                >
                  <span className="text-base font-bold">{predikat.label}</span>
                  <span className="text-xs font-normal opacity-75">{predikat.keterangan}</span>
                  <div className="w-full mt-1 bg-white/50 rounded-full h-2 overflow-hidden">
                    <div className="h-2 rounded-full transition-all duration-700"
                      style={{ width: `${score}%`, background: predikat.color }} />
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="py-6 text-center">
              <i className="fas fa-check-circle text-6xl text-green-500 mb-4 block" />
              <p className="text-slate-600">Jawaban Anda telah berhasil dikumpulkan.</p>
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
            {showResult && score !== null && predikat && (
              <div className="flex justify-between text-sm">
                <span className="text-slate-500">Predikat</span>
                <span className="font-bold" style={{ color: predikat.color }}>{predikat.label}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">Status</span>
              <span className="font-semibold text-green-600 flex items-center gap-1">
                <i className="fas fa-check-circle" /> Selesai
              </span>
            </div>
          </div>

          {/* Tombol lanjut ke konfirmasi */}
          <button
            onClick={() => setStep('konfirmasi')}
            className="w-full btn-primary py-3 rounded-xl flex items-center justify-center gap-2"
          >
            <i className="fas fa-arrow-right" />
            Lanjut
          </button>
        </div>
      )}

      {/* ── STEP 2: Konfirmasi Jawaban Tersimpan ── */}
      {step === 'konfirmasi' && (
        <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-md w-full text-center fade-in">

          {/* Icon centang besar */}
          <div className="flex justify-center mb-6">
            <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center">
              <i className="fas fa-check-circle text-green-500 text-5xl" />
            </div>
          </div>

          <h1 className="text-2xl font-bold text-slate-800 font-heading mb-2">
            Jawaban Tersimpan!
          </h1>
          <p className="text-slate-500 text-sm mb-6 leading-relaxed">
            Semua jawaban Anda telah berhasil dikumpulkan dan tersimpan di server.<br />
            Klik <strong>Keluar</strong> untuk mengakhiri sesi ujian.
          </p>

          {/* Info ringkas */}
          <div className="bg-green-50 border border-green-200 rounded-2xl p-4 mb-6 text-left space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">Peserta</span>
              <span className="font-semibold text-slate-700">{session?.username}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-slate-500">Mata Pelajaran</span>
              <span className="font-semibold text-slate-700">{session?.examData?.subject}</span>
            </div>
            {showResult && score !== null && predikat && (
              <div className="flex justify-between text-sm">
                <span className="text-slate-500">Nilai</span>
                <span className="font-bold text-lg" style={{ color: predikat.color }}>
                  {score} <span className="text-xs font-normal text-slate-400">/ 100</span>
                </span>
              </div>
            )}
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
      )}

    </div>
  );
}