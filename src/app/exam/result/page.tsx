'use client';
// src/app/exam/result/page.tsx

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SessionUser } from '@/types';
import { getPredikat } from '@/lib/scoring';
import KepsekPostLoginBanner from '@/components/kepsek-post-login-banner';
import DeviceTelemetryReporter from '@/components/device-telemetry-reporter';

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

    if (s?.userID && s?.token) {
      void fetch('/api/presence/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          path: '/exam/result',
          activity: 'Melihat Hasil Ujian',
          examId: s.examData?.id || '',
          examSubject: s.examData?.subject || '',
          force: true,
        }),
      }).catch(() => {});
    }
  }, [router]);

  async function handleLogout() {
    if (!session) return;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userID: session.userID, token: session.token }),
      });
    } finally {
      sessionStorage.clear();
      router.replace('/');
    }
  }

  const predikat = score !== null ? getPredikat(score) : null;
  const strokeColor = predikat ? predikat.color : '#94a3b8';

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 p-4 relative overflow-hidden font-sans">
      <KepsekPostLoginBanner mode="exam" session={session} />
      <DeviceTelemetryReporter session={session} currentPath="/exam/result" />
      {/* Background Decorative Gradients & Grid */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[60vw] h-[60vw] rounded-full bg-blue-600/15 blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[60vw] h-[60vw] rounded-full bg-indigo-600/15 blur-[120px]" />
        <div 
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.8) 1px, transparent 1px)`,
            backgroundSize: '28px 28px'
          }}
        />
      </div>

      {/* STEP 1: Tampilkan Nilai */}
      {step === 'nilai' && (
        <div className="relative z-10 bg-gradient-to-b from-slate-900/95 via-slate-900/95 to-slate-950/95 border border-white/15 backdrop-blur-2xl rounded-3xl shadow-2xl p-6 sm:p-8 max-w-md w-full text-center fade-in text-white">

          <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto mb-3 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-500 flex items-center justify-center shadow-lg shadow-blue-600/30 text-2xl sm:text-3xl">
            <i className="fas fa-trophy text-amber-300" />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white font-heading mb-1">Ujian Selesai!</h1>
          <p className="text-slate-400 text-xs sm:text-sm mb-5">
            {session?.examData?.subject} • {session?.username}
          </p>

          {showResult && score !== null ? (
            <>
              {/* Lingkaran nilai */}
              <div className="flex justify-center mb-4">
                <div className="relative w-36 h-36 sm:w-40 sm:h-40">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
                    <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="10" />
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
                    <span className="text-3xl sm:text-4xl font-extrabold font-heading" style={{ color: strokeColor }}>
                      {score}
                    </span>
                    <span className="text-[11px] text-slate-400 font-medium">dari 100</span>
                  </div>
                </div>
              </div>

              {/* Predikat */}
              {predikat && (
                <div
                  className="inline-flex flex-col items-center gap-1 px-5 py-2.5 rounded-xl border font-semibold text-xs sm:text-sm mb-5 w-full backdrop-blur-sm"
                  style={{ borderColor: predikat.border, background: predikat.bg, color: predikat.color }}
                >
                  <span className="text-sm sm:text-base font-extrabold">{predikat.label}</span>
                  <span className="text-[11px] font-normal opacity-80">{predikat.keterangan}</span>
                  <div className="w-full mt-1.5 bg-slate-950/40 rounded-full h-2 overflow-hidden border border-white/10">
                    <div className="h-2 rounded-full transition-all duration-700"
                      style={{ width: `${score}%`, background: predikat.color }} />
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="py-5 text-center">
              <i className="fas fa-check-circle text-5xl text-emerald-400 mb-3 block" />
              <p className="text-slate-300 text-xs sm:text-sm">Jawaban Anda telah berhasil dikumpulkan.</p>
            </div>
          )}

          {/* Info */}
          <div className="bg-slate-950/60 border border-white/10 rounded-2xl p-3.5 mb-5 text-left space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">Peserta</span>
              <span className="font-bold text-slate-200">{session?.username}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Mata Pelajaran</span>
              <span className="font-bold text-slate-200">{session?.examData?.subject}</span>
            </div>
            {showResult && score !== null && predikat && (
              <div className="flex justify-between">
                <span className="text-slate-400">Predikat</span>
                <span className="font-extrabold" style={{ color: predikat.color }}>{predikat.label}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-400">Status</span>
              <span className="font-bold text-emerald-400 flex items-center gap-1">
                <i className="fas fa-check-circle text-[10px]" /> Selesai
              </span>
            </div>
          </div>

          {/* Tombol lanjut ke konfirmasi */}
          <button
            onClick={() => setStep('konfirmasi')}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white font-extrabold text-sm shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 flex items-center justify-center gap-2 ring-1 ring-white/20 transition-all"
          >
            <span>Lanjut</span>
            <i className="fas fa-arrow-right text-xs" />
          </button>
        </div>
      )}

      {/* STEP 2: Konfirmasi Jawaban Tersimpan */}
      {step === 'konfirmasi' && (
        <div className="relative z-10 bg-gradient-to-b from-slate-900/95 via-slate-900/95 to-slate-950/95 border border-white/15 backdrop-blur-2xl rounded-3xl shadow-2xl p-6 sm:p-8 max-w-md w-full text-center fade-in text-white">

          {/* Icon centang besar */}
          <div className="flex justify-center mb-5">
            <div className="w-16 h-16 sm:w-20 sm:h-20 bg-emerald-500/15 border border-emerald-500/30 rounded-2xl flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <i className="fas fa-check-circle text-emerald-400 text-3xl sm:text-4xl" />
            </div>
          </div>

          <h1 className="text-xl sm:text-2xl font-black text-white font-heading mb-1.5">
            Jawaban Tersimpan!
          </h1>
          <p className="text-slate-300 text-xs sm:text-sm mb-5 leading-relaxed">
            Semua jawaban Anda telah berhasil dikumpulkan dan tersimpan aman di server.<br />
            Klik <strong>Keluar</strong> untuk mengakhiri sesi ujian.
          </p>

          {/* Info ringkas */}
          <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-3.5 mb-5 text-left space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-emerald-200/80">Peserta</span>
              <span className="font-bold text-white">{session?.username}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-emerald-200/80">Mata Pelajaran</span>
              <span className="font-bold text-white">{session?.examData?.subject}</span>
            </div>
            {showResult && score !== null && predikat && (
              <div className="flex justify-between">
                <span className="text-emerald-200/80">Nilai</span>
                <span className="font-extrabold text-sm" style={{ color: predikat.color }}>
                  {score} <span className="text-[10px] font-normal text-slate-400">/ 100</span>
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-emerald-200/80">Status</span>
              <span className="font-bold text-emerald-300 flex items-center gap-1">
                <i className="fas fa-check-circle text-[10px]" /> Selesai
              </span>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white font-extrabold text-sm shadow-lg shadow-blue-600/30 hover:shadow-blue-600/50 flex items-center justify-center gap-2 ring-1 ring-white/20 transition-all"
          >
            <i className="fas fa-sign-out-alt text-xs" />
            <span>Keluar</span>
          </button>
        </div>
      )}

    </div>
  );
}
