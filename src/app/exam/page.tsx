'use client';
// src/app/exam/page.tsx

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { SessionUser } from '@/types';

interface Question {
  question_id: string;
  type: string;
  content: string;
  image_url?: string;
  options: unknown;
  is_required: boolean;
  point: number;
}

type Answers = Record<string, unknown>;

const MAX_VIOLATIONS = 10;

export default function ExamPage() {
  const router = useRouter();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Answers>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [violations, setViolations] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'saved'>('idle');
  const [confirmModal, setConfirmModal] = useState<{
    show: boolean;
    unansweredCount: number;
    unansweredNums: number[];
    firstUnanswered: number;
  }>({ show: false, unansweredCount: 0, unansweredNums: [], firstUnanswered: 0 });

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const syncRef = useRef<NodeJS.Timeout | null>(null);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const violationsRef = useRef(0);
  const answersRef = useRef<Answers>({});
  const sessionRef = useRef<SessionUser | null>(null);
  const deadlineHandledRef = useRef(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) { router.replace('/login'); return; }
    const s: SessionUser = JSON.parse(raw);
    if (s.role !== 'Siswa' || !s.examData) { router.replace('/login'); return; }
    setSession(s);
    sessionRef.current = s;

    const duration = s.examData.duration * 60;
    const savedTime = sessionStorage.getItem(`timer_${s.examData.id}`);
    setTimeLeft(savedTime ? parseInt(savedTime) : duration);

    const fetchQuestions = async (retryCount = 0): Promise<void> => {
      try {
        const res = await fetch(`/api/exams/questions?examID=${s.examData!.id}&userID=${s.userID}&token=${s.token}`);
        const d = await res.json();
        // Jika sesi belum tersimpan di DB, retry 1x setelah 1.5 detik
        if (d.error && d.error.includes('Sesi') && retryCount < 2) {
          setTimeout(() => {
            void fetchQuestions(retryCount + 1);
          }, 1500);
          return;
        }
        if (d.error) { alert(d.error); router.replace('/login'); return; }
        setQuestions(d.questions || []);
        let finalAnswers = d.savedAnswers || {};
        try {
          const offlineKey = `offline_answers_${s.examData!.id}_${s.userID}`;
          const offlineRaw = localStorage.getItem(offlineKey);
          if (offlineRaw) {
            const offlineAnswers = JSON.parse(offlineRaw);
            const onlineCount = Object.keys(finalAnswers).length;
            const offlineCount = Object.keys(offlineAnswers).length;
            if (offlineCount > onlineCount) {
              finalAnswers = offlineAnswers;
              setTimeout(() => {
                void syncToServer(offlineAnswers, false);
              }, 2000);
            }
          }
        } catch { /* abaikan */ }
        if (Object.keys(finalAnswers).length > 0) {
          setAnswers(finalAnswers);
          answersRef.current = finalAnswers;
        }
        setLoading(false);
      } catch {
        alert('Gagal memuat soal. Periksa koneksi lalu coba login ulang.');
        router.replace('/login');
        setLoading(false);
      }
    };
    void fetchQuestions();
  }, [router]);

  useEffect(() => {
    if (!session || timeLeft <= 0 || loading) return;
    timerRef.current = setInterval(() => {
      setTimeLeft(t => {
        const next = t - 1;
        if (session.examData) sessionStorage.setItem(`timer_${session.examData.id}`, String(next));
        if (next <= 0) { clearInterval(timerRef.current!); handleAutoSubmit(); }
        return next;
      });
    }, 1000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [session, loading]);

  useEffect(() => {
    if (!session || loading) return;
    syncRef.current = setInterval(() => {
      syncToServer(answersRef.current, false);
    }, 20000);
    return () => { if (syncRef.current) clearInterval(syncRef.current); };
  }, [session, loading]);

  useEffect(() => {
    if (!session) return;
    let hiddenTimer: NodeJS.Timeout | null = null;
    let isProcessing = false; // mencegah double-trigger

    const handleVisibility = () => {
      if (document.hidden) {
        // Tab tersembunyi - mulai timer
        if (hiddenTimer) clearTimeout(hiddenTimer); // reset kalau ada timer lama
        hiddenTimer = setTimeout(async () => {
          if (isProcessing) return;
          isProcessing = true;

          // Pakai ref sebagai sumber kebenaran, bukan state
          const nv = violationsRef.current + 1;
          violationsRef.current = nv;
          setViolations(nv); // update tampilan

          try {
            if (nv >= MAX_VIOLATIONS) {
              await logAndForceSubmit();
            } else {
              alert(`[Peringatan] ${nv}/${MAX_VIOLATIONS}: Jangan berpindah tab saat ujian!`);
              await fetch('/api/responses/violation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  userID: session.userID,
                  examID: session.examData?.id,
                  token: session.token,
                  count: nv,
                  details: `Pindah tab lebih dari 10 detik (pelanggaran ke-${nv})`,
                }),
              });
            }
          } finally {
            isProcessing = false;
          }
        }, 10000);

      } else {
        // Tab kembali - batalkan timer
        if (hiddenTimer) {
          clearTimeout(hiddenTimer);
          hiddenTimer = null;
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (hiddenTimer) clearTimeout(hiddenTimer);
    };
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncToServer = useCallback(async (currentAnswers: Answers, showStatus = true) => {
    const s = sessionRef.current;
    if (!s?.examData) return;
    if (showStatus) setSyncStatus('syncing');
    try {
      const res = await fetch('/api/responses/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          examID: s.examData.id,
          answers: currentAnswers,
          violationCount: violationsRef.current,
        }),
      });
      let data: Record<string, unknown> | null = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (data && (data.forceSubmit === true || data.status === 'expired')) {
        if (!deadlineHandledRef.current) {
          deadlineHandledRef.current = true;
          if (timerRef.current) clearInterval(timerRef.current);
          if (syncRef.current) clearInterval(syncRef.current);
          if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
          const score = Number(data.score);
          const msg = String(data.message || 'Waktu ujian telah habis. Jawaban tersimpan dikumpulkan otomatis.');
          alert(msg);
          sessionStorage.removeItem(`timer_${s.examData.id}`);
          try { localStorage.removeItem(`offline_answers_${s.examData.id}_${s.userID}`); } catch { /* abaikan */ }
          const updSession = { ...s, viewResultsOnly: true, showExamResult: true };
          sessionStorage.setItem('ujianSession', JSON.stringify(updSession));
          if (Number.isFinite(score)) {
            sessionStorage.setItem('lastScore', String(score));
          }
          router.replace('/exam/result');
        }
        return;
      }

      if (showStatus) {
        setSyncStatus('saved');
        setTimeout(() => setSyncStatus('idle'), 2000);
      }
    } catch {
      if (showStatus) setSyncStatus('idle');
    }
  }, [router]);

  function setAnswer(qid: string, value: unknown) {
    const updated = { ...answersRef.current, [qid]: value };
    answersRef.current = updated;
    setAnswers(updated);
    // Simpan ke localStorage sebagai backup offline
    if (session?.examData) {
      try {
        localStorage.setItem(
          `offline_answers_${session.examData.id}_${session.userID}`,
          JSON.stringify(updated)
        );
      } catch { /* storage penuh, abaikan */ }
    }
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(() => {
      syncToServer(updated, true);
    }, 1000);
  }

  function formatTime(secs: number) {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function handleSubmit() {
    const unansweredList = questions
      .map((q, idx) => ({ q, idx }))
      .filter(({ q }) =>
        answersRef.current[q.question_id] === undefined ||
        answersRef.current[q.question_id] === '' ||
        (Array.isArray(answersRef.current[q.question_id]) &&
          (answersRef.current[q.question_id] as unknown[]).length === 0)
      );

    if (unansweredList.length > 0) {
      setConfirmModal({
        show: true,
        unansweredCount: unansweredList.length,
        unansweredNums: unansweredList.map(({ idx }) => idx + 1),
        firstUnanswered: unansweredList[0].idx,
      });
      return;
    }

    // Semua sudah dijawab - langsung kumpulkan
    doSubmit('Completed');
  }

  async function handleAutoSubmit() {
    await syncToServer(answersRef.current, false);
    alert('[Waktu] Waktu ujian habis! Semua jawaban yang sudah Anda isi telah dikumpulkan otomatis.');
    await doSubmit('Completed');
  }

  async function logAndForceSubmit() {
    await syncToServer(answersRef.current, false);
    alert('[Error] Terlalu banyak pelanggaran. Ujian Anda dikumpulkan dan dilaporkan.');
    await doSubmit('Curang');
  }

  async function doSubmit(status: string) {
    if (submitting || !session?.examData) return;
    setSubmitting(true);
    if (timerRef.current) clearInterval(timerRef.current);
    if (syncRef.current) clearInterval(syncRef.current);
    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    await syncToServer(answersRef.current, false);
    const res = await fetch('/api/responses/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userID: session.userID,
        examID: session.examData.id,
        answers: answersRef.current,
        customStatus: status,
      }),
    });
    const data = await res.json();
    if (data.success) {
      sessionStorage.removeItem(`timer_${session.examData.id}`);
      try { localStorage.removeItem(`offline_answers_${session.examData.id}_${session.userID}`); } catch { /* abaikan */ }
      const updSession = { ...session, viewResultsOnly: true, showExamResult: true };
      sessionStorage.setItem('ujianSession', JSON.stringify(updSession));
      sessionStorage.setItem('lastScore', String(data.score));
      router.replace('/exam/result');
    } else {
      alert('Gagal mengumpulkan: ' + data.message);
      setSubmitting(false);
    }
  }

  function toggleFlag(qid: string) {
    setFlagged(f => {
      const nf = new Set(f);
      if (nf.has(qid)) nf.delete(qid); else nf.add(qid);
      return nf;
    });
  }

  function getNavClass(q: Question, idx: number) {
    if (idx === currentIdx) return 'nav-num current';
    if (flagged.has(q.question_id)) return 'nav-num flagged';
    if (answersRef.current[q.question_id] !== undefined && answersRef.current[q.question_id] !== '') return 'nav-num answered';
    return 'nav-num';
  }

  const answeredCount = questions.filter(q =>
    answersRef.current[q.question_id] !== undefined && answersRef.current[q.question_id] !== ''
  ).length;

  // Soal yang belum dijawab (semua soal wajib)
  const unansweredNums = questions
    .map((q, idx) => ({ q, idx }))
    .filter(({ q }) => {
      const ans = answersRef.current[q.question_id];
      if (ans === undefined || ans === '') return true;
      // PG_KOMPLEKS wajib minimal 2 jawaban
      if (q.type === 'PG_KOMPLEKS') {
        return !Array.isArray(ans) || (ans as unknown[]).length < 2;
      }
      if (Array.isArray(ans)) return (ans as unknown[]).length === 0;
      return false;
    })
    .map(({ idx }) => idx + 1);

  const allAnswered = unansweredNums.length === 0;

  const q = questions[currentIdx];
  const timerDanger = timeLeft < 300;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center">
          <i className="fas fa-circle-notch fa-spin text-4xl text-blue-500 mb-4" />
          <p className="text-slate-600 font-medium">Memuat soal ujian...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-20 sm:pb-0">
      <header className="exam-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
          <div className="flex items-start sm:items-center gap-2 sm:gap-3 min-w-0">
            <button onClick={() => setSidebarOpen(v => !v)} className="text-white/80 hover:text-white lg:hidden flex-shrink-0">
              <i className="fas fa-bars text-xl" />
            </button>
            <div className="min-w-0">
              <h1 className="font-bold text-white font-heading text-sm sm:text-base truncate">{session?.examData?.subject}</h1>
              <p className="text-white/70 text-xs truncate">{session?.username}</p>
            </div>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-3 w-full sm:w-auto">
            <div className="text-xs text-white/60 hidden sm:flex items-center gap-1">
              {syncStatus === 'syncing' && <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>}
              {syncStatus === 'saved' && <><i className="fas fa-check text-green-300" /> Tersimpan</>}
            </div>
            <div className={`timer-capsule text-xs sm:text-base ${timerDanger ? 'animate-pulse border-red-400' : ''}`}>
              <i className={`fas fa-clock ${timerDanger ? 'text-red-400' : ''}`} />
              <span className={`font-bold ${timerDanger ? 'text-red-300' : ''}`}>{formatTime(timeLeft)}</span>
            </div>
            <button
              onClick={handleSubmit}
              disabled={submitting || !allAnswered}
              title={!allAnswered ? `${unansweredNums.length} soal belum dijawab` : 'Kumpulkan jawaban'}
              className={`hidden sm:flex px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all border items-center gap-1.5 sm:gap-2 flex-shrink-0 ${allAnswered
                  ? 'bg-white/20 hover:bg-white/30 text-white border-white/30'
                  : 'bg-white/10 text-white/40 border-white/20 cursor-not-allowed'
                }`}
            >
              {submitting
                ? <><i className="fas fa-circle-notch fa-spin" /><span className="hidden sm:inline">Mengumpulkan...</span><span className="sm:hidden">Kirim...</span></>
                : allAnswered
                  ? <><i className="fas fa-paper-plane" /><span className="sm:hidden">Kirim</span><span className="hidden sm:inline">Kumpulkan</span></>
                  : <><i className="fas fa-lock" /><span className="sm:hidden">{unansweredNums.length}</span><span className="hidden sm:inline">{unansweredNums.length} belum</span></>
              }
            </button>
          </div>
        </div>
      </header>

      {/* Progress bar kompak */}
      <div className="bg-white border-b border-slate-200 sticky top-[76px] sm:top-[57px] z-20">
        <div className="max-w-3xl mx-auto px-3 sm:px-4 py-2 flex items-center gap-2 sm:gap-3 text-[11px] sm:text-xs text-slate-500">
          <span className="font-bold text-green-600 whitespace-nowrap">{answeredCount}/{questions.length}</span>
          <div className="flex-1 bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div className="bg-green-500 h-1.5 rounded-full transition-all"
              style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }} />
          </div>
          <button onClick={() => setSidebarOpen(v => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition-all whitespace-nowrap flex-shrink-0">
            <i className="fas fa-th text-xs" />
            <span>Soal</span>
          </button>
        </div>
      </div>

      <div className="flex flex-1 max-w-7xl mx-auto w-full px-3 sm:px-4 py-4 sm:py-6 gap-4 sm:gap-6">
        <div className="flex-1 min-w-0">
          {q && (
            <div className="question-card p-4 sm:p-6 fade-in">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <span className="text-xs font-bold px-2 py-1 rounded-md bg-slate-100 text-slate-600 uppercase">
                    {q.type === 'PG' ? 'Pilihan Ganda' : q.type === 'PG_KOMPLEKS' ? 'PG Kompleks' : q.type === 'BS' ? 'Benar/Salah' : q.type === 'JODOH' ? 'Menjodohkan' : 'Esai'}
                  </span>
                  {q.is_required && <span className="text-xs text-red-500 font-semibold">*Wajib</span>}
                </div>
                <button
                  onClick={() => toggleFlag(q.question_id)}
                  className={`p-2 rounded-lg transition-all ${flagged.has(q.question_id) ? 'text-amber-500 bg-amber-50' : 'text-slate-400 hover:text-amber-500'}`}
                >
                  <i className={`fas fa-flag ${flagged.has(q.question_id) ? '' : 'far'}`} />
                </button>
              </div>
              <div className="question-content question-text text-slate-800 mb-5 sm:mb-6 text-sm sm:text-base leading-relaxed"
                dangerouslySetInnerHTML={{ __html: q.content }} />
              {q.image_url && (
                <div className="mb-5 sm:mb-6">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={q.image_url}
                    alt="Gambar soal"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-auto max-w-full max-h-[52vh] sm:max-h-[70vh] object-contain rounded-xl border border-slate-200 bg-white"
                  />
                </div>
              )}
              <QuestionInput q={q} answers={answers} setAnswer={setAnswer} />
            </div>
          )}
          <div className="hidden sm:flex gap-3 mt-4">
            <button onClick={() => setCurrentIdx(i => Math.max(0, i - 1))} disabled={currentIdx === 0}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 text-sm sm:text-base font-semibold hover:border-blue-300 hover:text-blue-600 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
              <i className="fas fa-arrow-left" /> Sebelumnya
            </button>
            <button onClick={() => setCurrentIdx(i => Math.min(questions.length - 1, i + 1))} disabled={currentIdx === questions.length - 1}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-blue-500 text-white text-sm sm:text-base font-semibold hover:bg-blue-600 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
              Selanjutnya <i className="fas fa-arrow-right" />
            </button>
          </div>
        </div>

        <aside className={`${sidebarOpen ? 'fixed inset-0 z-40 flex items-end justify-center sm:items-stretch sm:justify-end' : 'hidden'} lg:block lg:static lg:z-auto lg:w-64 flex-shrink-0`}>
          {sidebarOpen && <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />}
          <div className={`${sidebarOpen ? 'relative w-full sm:w-80 h-[82dvh] sm:max-h-screen overflow-y-auto rounded-t-2xl sm:rounded-2xl' : 'w-full h-fit'} bg-white border border-slate-200 shadow-lg p-4`}>
            <h3 className="font-bold text-slate-700 mb-3 flex items-center gap-2 font-heading">
              <i className="fas fa-th text-blue-500" /> Navigasi Soal
            </h3>
            <div className="flex flex-wrap gap-2 mb-4 text-xs text-slate-500">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500 inline-block" /> Dijawab</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-500 inline-block" /> Ditandai</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-500 inline-block" /> Sekarang</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5 max-h-[42dvh] sm:max-h-none overflow-y-auto pr-1">
              {questions.map((qs, idx) => (
                <button key={qs.question_id} className={getNavClass(qs, idx)}
                  onClick={() => { setCurrentIdx(idx); setSidebarOpen(false); }}>
                  {idx + 1}
                </button>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="flex justify-between"><span>Terjawab:</span><span className="font-bold text-green-600">{answeredCount}</span></div>
              <div className="flex justify-between"><span>Belum:</span><span className="font-bold text-red-500">{questions.length - answeredCount}</span></div>
              <div className="flex justify-between"><span>Ditandai:</span><span className="font-bold text-amber-600">{flagged.size}</span></div>
            </div>
            {unansweredNums.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-100">
                <p className="text-xs font-semibold text-red-500 mb-1.5 flex items-center gap-1">
                  <i className="fas fa-exclamation-circle" /> Belum dijawab:
                </p>
                <div className="flex flex-wrap gap-1">
                  {unansweredNums.slice(0, 10).map(n => (
                    <button key={n} onClick={() => { setCurrentIdx(n - 1); setSidebarOpen(false); }}
                      className="w-7 h-7 rounded bg-red-100 text-red-600 text-xs font-bold hover:bg-red-200 transition-all">
                      {n}
                    </button>
                  ))}
                  {unansweredNums.length > 10 && (
                    <span className="text-xs text-red-400 self-center">+{unansweredNums.length - 10} lagi</span>
                  )}
                </div>
              </div>
            )}
            <div className="mt-3 pt-3 border-t border-slate-100 text-xs flex items-center gap-1.5 text-slate-400">
              {syncStatus === 'syncing' && <><i className="fas fa-circle-notch fa-spin text-blue-400" /><span className="text-blue-500">Menyimpan jawaban...</span></>}
              {syncStatus === 'saved' && <><i className="fas fa-check-circle text-green-500" /><span className="text-green-600">Jawaban tersimpan</span></>}
              {syncStatus === 'idle' && <><i className="fas fa-shield-alt text-slate-300" /><span>Auto-save aktif</span></>}
            </div>
          </div>
        </aside>
      </div>
      {/* Modal konfirmasi soal belum dijawab */}
      {confirmModal.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}>
          <div className="bg-slate-800 rounded-3xl shadow-2xl w-full max-w-sm p-8 text-center fade-in">
            <div className="flex justify-center mb-5">
              <div className="w-20 h-20 rounded-full flex items-center justify-center"
                style={{ background: 'rgba(220,38,38,0.2)' }}>
                <div className="w-14 h-14 rounded-full bg-red-600 flex items-center justify-center">
                  <i className="fas fa-exclamation-triangle text-white text-2xl" />
                </div>
              </div>
            </div>
            <h2 className="text-xl font-bold text-white mb-3">
              Ada {confirmModal.unansweredCount} Soal Belum Dijawab
            </h2>
            <p className="text-slate-400 text-sm mb-4 leading-relaxed">
              Anda masih memiliki soal yang belum terjawab.<br />
              Yakin ingin mengakhiri ujian?
            </p>
            <div className="bg-slate-700/50 rounded-2xl p-3 mb-6">
              <p className="text-xs text-slate-400 mb-2">Nomor soal belum dijawab:</p>
              <div className="flex flex-wrap gap-1.5 justify-center">
                {confirmModal.unansweredNums.slice(0, 15).map(n => (
                  <button key={n}
                    onClick={() => { setConfirmModal(m => ({ ...m, show: false })); setCurrentIdx(n - 1); }}
                    className="w-8 h-8 rounded-lg bg-red-500/20 text-red-400 text-xs font-bold hover:bg-red-500/40 transition-all border border-red-500/30">
                    {n}
                  </button>
                ))}
                {confirmModal.unansweredNums.length > 15 && (
                  <span className="text-xs text-slate-400 self-center">+{confirmModal.unansweredNums.length - 15} lagi</span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-2">Klik nomor untuk ke soal tersebut</p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => { setConfirmModal(m => ({ ...m, show: false })); setCurrentIdx(confirmModal.firstUnanswered); }}
                className="flex-1 py-3 rounded-2xl font-semibold text-sm transition-all"
                style={{ background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.8)' }}>
                Batal
              </button>
              <button
                onClick={() => { setConfirmModal(m => ({ ...m, show: false })); doSubmit('Completed'); }}
                className="flex-1 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm transition-all">
                Ya, Akhiri
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile action bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 sm:hidden border-t border-slate-200 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80">
        <div className="max-w-7xl mx-auto px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
          <div className="grid grid-cols-4 gap-2">
            <button
              onClick={() => setCurrentIdx(i => Math.max(0, i - 1))}
              disabled={currentIdx === 0}
              className="h-10 rounded-xl border-2 border-slate-200 text-slate-600 text-xs font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <i className="fas fa-arrow-left mr-1" />
              Prev
            </button>
            <button
              onClick={() => setSidebarOpen(true)}
              className="h-10 rounded-xl border-2 border-slate-200 text-slate-600 text-xs font-semibold"
            >
              <i className="fas fa-th mr-1" />
              Soal
            </button>
            <button
              onClick={() => setCurrentIdx(i => Math.min(questions.length - 1, i + 1))}
              disabled={currentIdx === questions.length - 1}
              className="h-10 rounded-xl border-2 border-blue-200 text-blue-700 text-xs font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
            >
              Next
              <i className="fas fa-arrow-right ml-1" />
            </button>
            <button
              onClick={handleSubmit}
              disabled={submitting || !allAnswered}
              className={`h-10 rounded-xl text-xs font-semibold text-white ${
                allAnswered ? 'bg-blue-600 active:bg-blue-700' : 'bg-slate-300 cursor-not-allowed'
              }`}
            >
              {submitting ? (
                <><i className="fas fa-circle-notch fa-spin mr-1" />Kirim</>
              ) : allAnswered ? (
                <><i className="fas fa-paper-plane mr-1" />Kirim</>
              ) : (
                <><i className="fas fa-lock mr-1" />{unansweredNums.length}</>
              )}
            </button>
          </div>
        </div>
      </div>

    </div>
  );
}

function QuestionInput({ q, answers, setAnswer }: {
  q: Question; answers: Answers; setAnswer: (id: string, v: unknown) => void;
}) {
  const opts = Array.isArray(q.options) ? q.options as unknown[] : [];

  if (q.type === 'PG') {
    return (
      <div className="space-y-3">
        {opts.map((opt, i) => {
          const text = String(opt);
          const isChecked = answers[q.question_id] === text;
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input type="radio" name={q.question_id} value={text} checked={isChecked}
                onChange={() => setAnswer(q.question_id, text)} className="sr-only" />
              <div className="custom-radio"><div className="custom-radio-dot" /></div>
              <span className="question-content" dangerouslySetInnerHTML={{ __html: text }} />
            </label>
          );
        })}
      </div>
    );
  }

  if (q.type === 'PG_KOMPLEKS') {
    const selected: string[] = Array.isArray(answers[q.question_id]) ? answers[q.question_id] as string[] : [];
    const kurang = selected.length < 2;
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs text-slate-500 italic">*Pilih minimal 2 jawaban yang benar</p>
          {kurang && selected.length > 0 && (
            <span className="text-xs font-semibold text-amber-600 flex items-center gap-1">
              <i className="fas fa-exclamation-circle" /> Belum memenuhi minimal 2 jawaban
            </span>
          )}
          {!kurang && (
            <span className="text-xs font-semibold text-green-600 flex items-center gap-1">
              <i className="fas fa-check-circle" /> {selected.length} dipilih
            </span>
          )}
        </div>
        {opts.map((opt, i) => {
          const text = String(opt);
          const isChecked = selected.includes(text);
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input type="checkbox" checked={isChecked} className="sr-only"
                onChange={() => {
                  if (isChecked) {
                    // Boleh uncheck kapanpun
                    const next = selected.filter(x => x !== text);
                    setAnswer(q.question_id, next);
                  } else {
                    // Centang baru - selalu boleh, tapi tandai jika kurang dari 2
                    const next = [...selected, text];
                    setAnswer(q.question_id, next);
                  }
                }} />
              <div className="custom-radio rounded-md"><div className="custom-radio-dot rounded-sm" /></div>
              <span className="question-content" dangerouslySetInnerHTML={{ __html: text }} />
            </label>
          );
        })}
        {/* <- TARUH DI SINI - setelah opts.map, sebelum </div> penutup */}
      {kurang && selected.length > 0 && (
        <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2 text-xs text-amber-700">
          <i className="fas fa-info-circle flex-shrink-0" />
            Soal ini membutuhkan minimal 2 jawaban. Periksa kembali apakah ada jawaban lain yang benar.
        </div>
      )}
      {selected.length === 0 && (
        <div className="mt-2 p-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-2 text-xs text-blue-700">
          <i className="fas fa-info-circle flex-shrink-0" />
          Pilih minimal 2 jawaban yang benar untuk soal ini.
        </div>
      )}
      </div>
    );
  }

  if (q.type === 'BS') {
    const bsAnswers = (answers[q.question_id] as Record<string, string>) || {};
    return (
      <div className="space-y-3">
        {opts.map((stmt, i) => (
          <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-slate-50 rounded-xl border border-slate-200">
            <div className="flex-1 question-content text-sm" dangerouslySetInnerHTML={{ __html: String(stmt) }} />
            <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto sm:flex-shrink-0">
              {['Benar', 'Salah'].map(val => (
                <button key={val}
                  onClick={() => setAnswer(q.question_id, { ...bsAnswers, [i]: val })}
                  className={`px-3 sm:px-4 py-2 rounded-lg text-sm font-semibold border-2 transition-all w-full sm:w-auto ${bsAnswers[i] === val
                    ? val === 'Benar' ? 'bg-green-500 border-green-500 text-white' : 'bg-red-500 border-red-500 text-white'
                    : 'border-slate-200 text-slate-600 hover:border-blue-300'
                    }`}>{val}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (q.type === 'JODOH') {
    const pairs = opts as Array<{ q: string; a: string }>;
    const jodohAns = (answers[q.question_id] as Record<string, string>) || {};
    const allAnswers = [...new Set(pairs.map(p => p.a))].sort();

    // Kumpulkan jawaban yang sudah dipilih oleh pasangan LAIN
    const usedAnswers = Object.entries(jodohAns)
      .filter(([key]) => key !== '') // semua pasangan
      .map(([, val]) => val)
      .filter(Boolean);

    return (
      <div className="space-y-3">
        <p className="text-xs text-slate-500 italic mb-1">
          *Pasangkan setiap item dengan jawaban yang tepat - setiap jawaban hanya bisa dipilih sekali
        </p>
        {pairs.map((pair, i) => {
          const currentVal = jodohAns[pair.q] || '';
          // Jawaban yang sudah dipakai pasangan LAIN (bukan pasangan ini sendiri)
          const usedByOthers = Object.entries(jodohAns)
            .filter(([key, val]) => key !== pair.q && val)
            .map(([, val]) => val);

          return (
            <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
              {/* Kolom pertanyaan */}
              <div className="w-full sm:flex-1 p-3 bg-blue-50 rounded-xl border border-blue-100 text-sm font-medium text-blue-800">
                {pair.q}
              </div>
              <i className="fas fa-arrow-right text-slate-400 hidden sm:block flex-shrink-0" />
              {/* Dropdown jawaban - filter yang sudah dipakai pasangan lain */}
              <select
                value={currentVal}
                onChange={e => setAnswer(q.question_id, { ...jodohAns, [pair.q]: e.target.value })}
                className={`w-full sm:flex-1 input-modern text-sm ${currentVal ? 'border-green-300 bg-green-50' : ''}`}>
                <option value="">-- Pilih jawaban --</option>
                {allAnswers.map(a => (
                  <option
                    key={a}
                    value={a}
                    disabled={usedByOthers.includes(a)}
                    style={{ color: usedByOthers.includes(a) ? '#94a3b8' : undefined }}
                  >
                    {usedByOthers.includes(a) ? `v ${a} (sudah dipilih)` : a}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        {/* Progress pasangan */}
        <div className="flex items-center justify-between mt-1 text-xs text-slate-400">
          <span>{Object.values(jodohAns).filter(Boolean).length} / {pairs.length} pasangan dijodohkan</span>
          {Object.values(jodohAns).filter(Boolean).length === pairs.length && (
            <span className="text-green-600 font-semibold flex items-center gap-1">
              <i className="fas fa-check-circle" /> Semua terjodohkan
            </span>
          )}
        </div>
      </div>
    );
  }

  if (q.type === 'Esai') {
    return (
      <textarea value={String(answers[q.question_id] || '')}
        onChange={e => setAnswer(q.question_id, e.target.value)}
        rows={6} placeholder="Tuliskan jawaban Anda di sini..."
        className="w-full p-3 sm:p-4 border-2 border-slate-200 rounded-xl text-sm resize-y focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all"
        style={{ userSelect: 'text' }} />
    );
  }

  return null;
}
