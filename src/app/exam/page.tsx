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

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const syncRef = useRef<NodeJS.Timeout | null>(null);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const violationsRef = useRef(0);
  const answersRef = useRef<Answers>({});
  const sessionRef = useRef<SessionUser | null>(null);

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

    fetch(`/api/exams/questions?examID=${s.examData.id}&userID=${s.userID}&token=${s.token}`)
      .then(r => r.json())
      .then(d => {
        if (d.error) { alert(d.error); router.replace('/login'); return; }
        setQuestions(d.questions || []);
        let finalAnswers = d.savedAnswers || {};
        try {
          const offlineKey = `offline_answers_${s.examData!.id}_${s.userID}`;
          const offlineRaw = localStorage.getItem(offlineKey);
          if (offlineRaw) {
            const offlineAnswers = JSON.parse(offlineRaw);
            const onlineCount  = Object.keys(finalAnswers).length;
            const offlineCount = Object.keys(offlineAnswers).length;
            if (offlineCount > onlineCount) {
              finalAnswers = offlineAnswers;
              setTimeout(() => syncToServer(offlineAnswers, false), 2000);
            }
          }
        } catch { /* abaikan */ }
        if (Object.keys(finalAnswers).length > 0) {
          setAnswers(finalAnswers);
          answersRef.current = finalAnswers;
        }
        setLoading(false);
      });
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
        // Tab tersembunyi — mulai timer
        if (hiddenTimer) clearTimeout(hiddenTimer); // reset kalau ada timer lama
        hiddenTimer = setTimeout(() => {
          if (isProcessing) return;
          isProcessing = true;

          // Pakai ref sebagai sumber kebenaran, bukan state
          const nv = violationsRef.current + 1;
          violationsRef.current = nv;
          setViolations(nv); // update tampilan

          if (nv >= MAX_VIOLATIONS) {
            logAndForceSubmit();
          } else {
            alert(`⚠️ Peringatan ${nv}/${MAX_VIOLATIONS}: Jangan berpindah tab saat ujian!`);
            fetch('/api/responses/violation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userID: session.userID,
                examID: session.examData?.id,
                count: nv,
                details: `Pindah tab lebih dari 10 detik (pelanggaran ke-${nv})`,
              }),
            });
          }

          isProcessing = false;
        }, 10000);

      } else {
        // Tab kembali — batalkan timer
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
      await fetch('/api/responses/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          examID: s.examData.id,
          answers: currentAnswers,
          violationCount: violationsRef.current,
        }),
      });
      if (showStatus) {
        setSyncStatus('saved');
        setTimeout(() => setSyncStatus('idle'), 2000);
      }
    } catch {
      if (showStatus) setSyncStatus('idle');
    }
  }, []);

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

  async function handleSubmit() {
    const unanswered = questions.filter(q => q.is_required && !answersRef.current[q.question_id]);
    if (unanswered.length > 0) {
      if (!confirm(`Masih ada ${unanswered.length} soal wajib yang belum dijawab. Tetap kumpulkan?`)) return;
    }
    if (!confirm('Apakah Anda yakin ingin mengumpulkan jawaban?')) return;
    await doSubmit('Completed');
  }

  async function handleAutoSubmit() {
    await syncToServer(answersRef.current, false);
    alert('⏰ Waktu ujian habis! Semua jawaban yang sudah Anda isi telah dikumpulkan otomatis.');
    await doSubmit('Completed');
  }

  async function logAndForceSubmit() {
    await syncToServer(answersRef.current, false);
    alert('❌ Terlalu banyak pelanggaran. Ujian Anda dikumpulkan dan dilaporkan.');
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
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="exam-header sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => setSidebarOpen(v => !v)} className="text-white/80 hover:text-white lg:hidden">
              <i className="fas fa-bars text-xl" />
            </button>
            <div>
              <h1 className="font-bold text-white font-heading text-sm sm:text-base">{session?.examData?.subject}</h1>
              <p className="text-white/70 text-xs">{session?.username}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-xs text-white/60 hidden sm:flex items-center gap-1">
              {syncStatus === 'syncing' && <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>}
              {syncStatus === 'saved' && <><i className="fas fa-check text-green-300" /> Tersimpan</>}
            </div>
            <div className={`timer-capsule text-sm sm:text-base ${timerDanger ? 'animate-pulse border-red-400' : ''}`}>
              <i className={`fas fa-clock ${timerDanger ? 'text-red-400' : ''}`} />
              <span className={`font-bold ${timerDanger ? 'text-red-300' : ''}`}>{formatTime(timeLeft)}</span>
            </div>
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="bg-white/20 hover:bg-white/30 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-all border border-white/30 flex items-center gap-2"
            >
              {submitting
                ? <><i className="fas fa-circle-notch fa-spin" /> Mengumpulkan...</>
                : <><i className="fas fa-paper-plane" /><span className="hidden sm:inline">Kumpulkan</span></>
              }
            </button>
          </div>
        </div>
      </header>

      {/* Progress + Grid Navigasi UNBK Style */}
      <div className="bg-white border-b border-slate-200 sticky top-[57px] z-20">
        <div className="max-w-7xl mx-auto px-4 pt-2 flex items-center justify-between text-xs text-slate-500">
          <span><span className="font-bold text-green-600">{answeredCount}</span>/{questions.length} terjawab</span>
          <div className="flex-1 mx-4 bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div className="bg-green-500 h-1.5 rounded-full transition-all"
              style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }} />
          </div>
          <span>Soal {currentIdx + 1}/{questions.length}</span>
        </div>
        <div className="max-w-7xl mx-auto px-4 py-2 overflow-x-auto">
          <div className="flex gap-1.5 min-w-max">
            {questions.map((qs, idx) => {
              const isAnswered = answersRef.current[qs.question_id] !== undefined && answersRef.current[qs.question_id] !== "";
              const isFlagged  = flagged.has(qs.question_id);
              const isCurrent  = idx === currentIdx;
              return (
                <button key={qs.question_id}
                  onClick={() => setCurrentIdx(idx)}
                  className={`w-8 h-8 rounded-lg text-xs font-bold flex-shrink-0 transition-all border-2
                    ${isCurrent  ? "bg-blue-500 text-white border-blue-500 scale-110 shadow-md"
                    : isFlagged  ? "bg-amber-400 text-white border-amber-400"
                    : isAnswered ? "bg-green-500 text-white border-green-500"
                    :              "bg-white text-slate-500 border-slate-200 hover:border-blue-300"}`}>
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 pb-1.5 flex items-center gap-4 text-xs text-slate-400">
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-green-500 inline-block" />Dijawab</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-amber-400 inline-block" />Ditandai</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-500 inline-block" />Sekarang</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border-2 border-slate-200 inline-block" />Belum</span>
        </div>
      </div>

      <div className="flex flex-1 max-w-7xl mx-auto w-full px-4 py-6 gap-6">
        <div className="flex-1 min-w-0">
          {q && (
            <div className="question-card p-6 fade-in">
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                  <span className="bg-blue-500 text-white text-xs font-bold px-3 py-1 rounded-full">
                    {String(currentIdx + 1).padStart(2, '0')}
                  </span>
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
              <div className="question-content question-text text-slate-800 mb-6 text-base leading-relaxed"
                dangerouslySetInnerHTML={{ __html: q.content }} />
              {q.image_url && (
                <div className="mb-6">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={q.image_url} alt="Gambar soal" className="max-w-full rounded-xl border border-slate-200" />
                </div>
              )}
              <QuestionInput q={q} answers={answers} setAnswer={setAnswer} />
            </div>
          )}
          <div className="flex justify-between mt-4">
            <button onClick={() => setCurrentIdx(i => Math.max(0, i - 1))} disabled={currentIdx === 0}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:border-blue-300 hover:text-blue-600 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
              <i className="fas fa-arrow-left" /> Sebelumnya
            </button>
            <button onClick={() => setCurrentIdx(i => Math.min(questions.length - 1, i + 1))} disabled={currentIdx === questions.length - 1}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-500 text-white font-semibold hover:bg-blue-600 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
              Selanjutnya <i className="fas fa-arrow-right" />
            </button>
          </div>
        </div>

        <aside className={`${sidebarOpen ? 'fixed inset-0 z-40 flex justify-end' : 'hidden'} lg:block lg:static lg:z-auto lg:w-64 flex-shrink-0`}>
          {sidebarOpen && <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />}
          <div className={`${sidebarOpen ? 'relative w-72' : 'w-full'} bg-white rounded-2xl border border-slate-200 shadow-lg p-4 h-fit ${sidebarOpen ? 'max-h-screen overflow-y-auto' : ''}`}>
            <h3 className="font-bold text-slate-700 mb-3 flex items-center gap-2 font-heading">
              <i className="fas fa-th text-blue-500" /> Navigasi Soal
            </h3>
            <div className="flex flex-wrap gap-2 mb-4 text-xs text-slate-500">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500 inline-block" /> Dijawab</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-500 inline-block" /> Ditandai</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-500 inline-block" /> Sekarang</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {questions.map((qs, idx) => (
                <button key={qs.question_id} className={getNavClass(qs, idx)}
                  onClick={() => { setCurrentIdx(idx); setSidebarOpen(false); }}>
                  {idx + 1}
                </button>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="flex justify-between"><span>Terjawab:</span><span className="font-bold text-green-600">{answeredCount}</span></div>
              <div className="flex justify-between"><span>Belum:</span><span className="font-bold text-slate-600">{questions.length - answeredCount}</span></div>
              <div className="flex justify-between"><span>Ditandai:</span><span className="font-bold text-amber-600">{flagged.size}</span></div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-xs flex items-center gap-1.5 text-slate-400">
              {syncStatus === 'syncing' && <><i className="fas fa-circle-notch fa-spin text-blue-400" /><span className="text-blue-500">Menyimpan jawaban...</span></>}
              {syncStatus === 'saved' && <><i className="fas fa-check-circle text-green-500" /><span className="text-green-600">Jawaban tersimpan</span></>}
              {syncStatus === 'idle' && <><i className="fas fa-shield-alt text-slate-300" /><span>Auto-save aktif</span></>}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function QuestionInput({ q, answers, setAnswer }: {
  q: Question; answers: Answers; setAnswer: (id: string, v: unknown) => void;
}) {
  const opts = Array.isArray(q.options) ? q.options as unknown[] : [];

  if (q.type === 'PG') {
    const letters = ['A', 'B', 'C', 'D', 'E'];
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
              <span className="font-bold text-blue-500 mr-3 flex-shrink-0">{letters[i]}</span>
              <span className="question-content" dangerouslySetInnerHTML={{ __html: text }} />
            </label>
          );
        })}
      </div>
    );
  }

  if (q.type === 'PG_KOMPLEKS') {
    const letters = ['A', 'B', 'C', 'D', 'E'];
    const selected: string[] = Array.isArray(answers[q.question_id]) ? answers[q.question_id] as string[] : [];
    return (
      <div className="space-y-3">
        <p className="text-xs text-slate-500 italic mb-2">*Pilih semua jawaban yang benar</p>
        {opts.map((opt, i) => {
          const text = String(opt);
          const isChecked = selected.includes(text);
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input type="checkbox" checked={isChecked} className="sr-only"
                onChange={() => {
                  const next = isChecked ? selected.filter(x => x !== text) : [...selected, text];
                  setAnswer(q.question_id, next);
                }} />
              <div className="custom-radio rounded-md"><div className="custom-radio-dot rounded-sm" /></div>
              <span className="font-bold text-purple-500 mr-3 flex-shrink-0">{letters[i]}</span>
              <span className="question-content" dangerouslySetInnerHTML={{ __html: text }} />
            </label>
          );
        })}
      </div>
    );
  }

  if (q.type === 'BS') {
    const bsAnswers = (answers[q.question_id] as Record<string, string>) || {};
    return (
      <div className="space-y-3">
        {opts.map((stmt, i) => (
          <div key={i} className="flex items-center gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200">
            <div className="flex-1 question-content text-sm" dangerouslySetInnerHTML={{ __html: String(stmt) }} />
            <div className="flex gap-2 flex-shrink-0">
              {['Benar', 'Salah'].map(val => (
                <button key={val}
                  onClick={() => setAnswer(q.question_id, { ...bsAnswers, [i]: val })}
                  className={`px-4 py-2 rounded-lg text-sm font-semibold border-2 transition-all ${bsAnswers[i] === val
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
    const shuffled = [...new Set(pairs.map(p => p.a))].sort();
    return (
      <div className="space-y-3">
        {pairs.map((pair, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="flex-1 p-3 bg-blue-50 rounded-xl border border-blue-100 text-sm font-medium text-blue-800">{pair.q}</div>
            <i className="fas fa-arrow-right text-slate-400" />
            <select value={jodohAns[pair.q] || ''}
              onChange={e => setAnswer(q.question_id, { ...jodohAns, [pair.q]: e.target.value })}
              className="flex-1 input-modern text-sm">
              <option value="">-- Pilih --</option>
              {shuffled.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
        ))}
      </div>
    );
  }

  if (q.type === 'Esai') {
    return (
      <textarea value={String(answers[q.question_id] || '')}
        onChange={e => setAnswer(q.question_id, e.target.value)}
        rows={6} placeholder="Tuliskan jawaban Anda di sini..."
        className="w-full p-4 border-2 border-slate-200 rounded-xl text-sm resize-y focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all"
        style={{ userSelect: 'text' }} />
    );
  }

  return null;
}