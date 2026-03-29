'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SessionUser, Exam, Question, ShuffleConfig } from '@/types';

type QuestionForm = Omit<Partial<Question>, 'point'> & { point: string };

const EMPTY_EXAM = {
  subject: '', kelasList: [] as string[], date: '', endDate: '',
  duration: 60, pin: '', shuffleConfig: {
    PG: true, PG_KOMPLEKS: true, BS: true, JODOH: true, Esai: true
  } as ShuffleConfig,
};

function ModalWrapper({
  onClose,
  children,
  maxWidth = '540px',
  fullScreen = false,
}: {
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
  fullScreen?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;
  return createPortal(
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      width: '100vw',
      height: '100vh',
      zIndex: 99999,
      // Mengizinkan scroll hanya jika tidak dalam mode fullScreen (biasanya untuk desktop)
      overflowY: 'auto',
      overflowX: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    }} className="no-print">

      {/* 1. Backdrop Hitam */}
      <div style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        background: 'rgba(0,0,0,0.5)',
      }} onClick={onClose} />

      {/* 2. Container Wrapper */}
      <div style={{
        position: 'relative',
        zIndex: 1,
        display: 'flex',
        justifyContent: 'center',
        alignItems: fullScreen ? 'stretch' : 'flex-start',
        minHeight: '100%',
        // Hilangkan padding jika fullScreen agar benar-benar menempel ke layar
        padding: fullScreen ? '0' : '16px 16px 40px 16px',
        pointerEvents: 'none', // Klik menembus ke backdrop jika area kosong di klik
      }}>

        {/* 3. Modal Card */}
        <div style={{
          position: 'relative',
          background: 'white',
          pointerEvents: 'auto', // Mengaktifkan kembali klik di dalam modal
          width: fullScreen ? '70%' : '90%',
          // LOGIKA UTAMA: Jika mobile/fullScreen gunakan 100%, jika tidak gunakan maxWidth
          maxWidth: fullScreen ? '100%' : (maxWidth || '60%'),
          // Jika fullScreen, tinggi harus 100% agar menutup layar mobile
          minHeight: fullScreen ? '100vh' : 'auto',
          borderRadius: fullScreen ? '0' : '16px',
          boxShadow: '0 25px 50px rgba(0,0,0,0.3)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden', // Menjaga konten tidak keluar dari border radius
        }}>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

function getSession(): SessionUser | null {
  try {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return null;
    return JSON.parse(raw) as SessionUser;
  } catch { return null; }
}

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr.map(v => v.trim()).filter(Boolean)));
  if (Array.isArray(raw)) return uniq(raw.map(v => String(v || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map(v => String(v || '')));
    } catch {
      // fallback split biasa
    }
    return uniq(text.split(','));
  }
  return [];
}

export default function ExamsPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [showExamModal, setShowExamModal] = useState(false);
  const [editExam, setEditExam] = useState<Exam | null>(null);
  const [examForm, setExamForm] = useState(EMPTY_EXAM);
  const [saving, setSaving] = useState(false);
  const [activeExamId, setActiveExamId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [showQModal, setShowQModal] = useState(false);
  const [editQ, setEditQ] = useState<Partial<Question> | null>(null);
  const [qForm, setQForm] = useState<QuestionForm>({
    type: 'PG', content: '', options: [], correct_answer: '', is_required: true, point: ''
  });
  const safeDuration = Number.isFinite(Number(examForm.duration)) && Number(examForm.duration) > 0
    ? Number(examForm.duration)
    : 60;

  const loadExams = useCallback(async (s: SessionUser) => {
    setLoading(true);
    const res = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setExams(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    void loadExams(s);
    const intervalId = window.setInterval(() => {
      void loadExams(s);
    }, 30000);

    async function loadConfig() {
      try {
        const res = await fetch('/api/config');
        const d = await res.json();
        const nextKelas = normalizeStringList(d.listKelas);
        const nextMapel = normalizeStringList(d.listMapel);
        setListKelas(nextKelas);
        setListMapel(nextMapel);
      } catch {
        setListKelas([]);
        setListMapel([]);
      }
    }

    void loadConfig();
    return () => window.clearInterval(intervalId);
  }, [loadExams]);

  const loadQuestions = async (examId: string, s: SessionUser) => {
    const res = await fetch(`/api/questions?examID=${examId}&userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setQuestions(Array.isArray(data) ? data : []);
  };

  useEffect(() => {
    if (editExam) return;
    if (examForm.subject && !listMapel.includes(examForm.subject)) {
      setExamForm(f => ({ ...f, subject: '' }));
    }
  }, [editExam, examForm.subject, listMapel]);

  function toggleKelasExam(k: string) {
    setExamForm(f => ({
      ...f,
      kelasList: f.kelasList.includes(k)
        ? f.kelasList.filter(x => x !== k)
        : [...f.kelasList, k],
    }));
  }

  function openNewExam() {
    setEditExam(null);
    setExamForm({ ...EMPTY_EXAM, kelasList: [] });
    setShowExamModal(true);
  }

  function openEditExam(exam: Exam) {
    setEditExam(exam);
    const kelasList = String(exam.kelas || '').split(',').map(k => k.trim()).filter(Boolean);
    const utcToWIBLocal = (d: string) => {    // <- di luar setExamForm
      if (!d) return '';
      const dt = new Date(d);
      dt.setHours(dt.getHours() + 7);
      return dt.toISOString().slice(0, 16);
    };
    setExamForm({
      subject: exam.subject, kelasList,
      date: utcToWIBLocal(exam.start_date),
      endDate: utcToWIBLocal(exam.end_date),
      duration: exam.duration, pin: exam.pin,
      shuffleConfig: exam.shuffle_config || { PG: true, PG_KOMPLEKS: true, BS: true, JODOH: true, Esai: true },
    });
    setShowExamModal(true);
  }

  async function saveExam() {
    const session = getSession();
    if (!session) return;
    if (!examForm.subject) { alert('Mata pelajaran wajib dipilih.'); return; }
    if (examForm.kelasList.length === 0) { alert('Pilih minimal satu kelas.'); return; }
    if (!examForm.date || !examForm.endDate) { alert('Waktu mulai dan selesai wajib diisi.'); return; }
    const normalizedPinSeed = String(examForm.pin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normalizedPinSeed && normalizedPinSeed.length < 6) {
      alert('Kunci token minimal 6 karakter (huruf kapital dan angka).');
      return;
    }
    setSaving(true);
    // Tambah offset WIB (+07:00) agar tersimpan dengan timezone yang benar
    const toWIB = (dt: string) => dt ? dt + ':00+07:00' : dt;
    const payload = {
      userID: session.userID, token: session.token,
      subject: examForm.subject, kelas: examForm.kelasList.join(','),
      date: toWIB(examForm.date), endDate: toWIB(examForm.endDate),
      duration: examForm.duration, pin: normalizedPinSeed,
      shuffleConfig: examForm.shuffleConfig,
      ...(editExam ? { examId: editExam.exam_id } : {}),
    };
    const res = await fetch('/api/exams', {
      method: editExam ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) { setShowExamModal(false); loadExams(session); }
    else alert(data.message || 'Gagal menyimpan.');
    setSaving(false);
  }

  async function deleteExam(examId: string) {
    const session = getSession();
    if (!session || !confirm('Hapus ujian ini?')) return;
    await fetch('/api/exams', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID, token: session.token, examId }),
    });
    loadExams(session);
    if (activeExamId === examId) setActiveExamId(null);
  }

  function openQuestionsPanel(examId: string) {
    if (!session) return;
    setActiveExamId(examId);
    loadQuestions(examId, session);
  }

  function openNewQuestion() {
    setEditQ(null);
    setQForm({ type: 'PG', content: '', options: [], correct_answer: '', is_required: true, point: '' });
    setShowQModal(true);
  }

  function openEditQuestion(q: Question) {
    setEditQ(q);
    setQForm({ ...q, point: String(q.point ?? '') });
    setShowQModal(true);
  }

  async function saveQuestion() {
    const session = getSession();
    if (!session || !activeExamId) return;
    const parsedPoint = parseFloat(String(qForm.point || '').replace(',', '.'));
    if (!Number.isFinite(parsedPoint) || parsedPoint <= 0) {
      alert('Bobot nilai wajib diisi dan harus lebih dari 0.');
      return;
    }
    setSaving(true);
    const payload = {
      userID: session.userID, token: session.token, examId: activeExamId,
      ...qForm,
      point: parsedPoint,
      questionId: editQ ? (editQ as Question).question_id : undefined,
    };
    const res = await fetch('/api/questions', {
      method: editQ ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) { setShowQModal(false); loadQuestions(activeExamId, session); }
    else alert(data.message);
    setSaving(false);
  }

  async function deleteQuestion(questionId: string) {
    const session = getSession();
    if (!session || !activeExamId || !confirm('Hapus soal ini?')) return;
    await fetch('/api/questions', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID, token: session.token, questionId }),
    });
    loadQuestions(activeExamId, session);
  }

  const statusBadge = (s: string) => ({
    'Aktif': 'bg-green-100 text-green-700',
    'Non-Aktif': 'bg-slate-100 text-slate-600',
    'Completed': 'bg-blue-100 text-blue-700',
  }[s] || 'bg-slate-100 text-slate-600');
  const formatPinExpiry = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '--:--';

  const activeExam = exams.find(e => e.exam_id === activeExamId);

  return (
    <div className="space-y-6 fade-in">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading">Manajemen Ujian</h1>
          <p className="text-slate-500 text-sm">Buat, edit, dan kelola soal ujian</p>
        </div>
        <button onClick={openNewExam} className="btn-primary flex items-center gap-2 px-5">
          <i className="fas fa-plus" /> Ujian Baru
        </button>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Daftar Ujian */}
        <div className="dash-card">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-file-alt text-blue-500" /> Daftar Ujian
              <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2 py-0.5 rounded-full">{exams.length}</span>
            </h2>
          </div>
          <div className="overflow-x-auto">
            {loading ? (
              <div className="p-8 text-center text-slate-400"><i className="fas fa-circle-notch fa-spin text-2xl" /></div>
            ) : exams.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                <i className="fas fa-folder-open text-4xl mb-2 block" />Belum ada ujian
              </div>
            ) : (
              <table className="table-modern">
                <thead>
                  <tr><th>Mata Pelajaran</th><th>Kelas</th><th>Status</th><th>PIN Ujian</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  {exams.map(exam => (
                    <tr key={exam.exam_id} className={activeExamId === exam.exam_id ? 'bg-blue-50' : ''}>
                      <td>
                        <div className="font-semibold text-slate-800 text-sm">{exam.subject}</div>
                        <div className="text-xs text-slate-400">{exam.duration} menit</div>
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {String(exam.kelas || '').split(',').map(k => k.trim()).filter(Boolean).map(k => (
                            <span key={k} className="text-xs bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-semibold">{k}</span>
                          ))}
                        </div>
                      </td>
                      <td><span className={`badge ${statusBadge(exam.status)}`}>{exam.status}</span></td>
                      <td>
                        <div className="space-y-1">
                          <code className="bg-slate-100 px-2 py-1 rounded text-xs font-mono inline-block">
                            {exam.dynamic_pin || '------'}
                          </code>
                          <p className="text-[11px]">
                            <span className={`px-1.5 py-0.5 rounded font-semibold ${
                              exam.dynamic_pin_phase === 'initial'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-emerald-100 text-emerald-700'
                            }`}>
                              {exam.dynamic_pin_phase === 'initial' ? 'PIN Awal (0-15 menit)' : 'PIN Dinamis'}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {exam.dynamic_pin_phase === 'initial' ? 'Berakhir:' : 'Ganti:'} {formatPinExpiry(exam.dynamic_pin_expires_at)}
                          </p>
                        </div>
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <button onClick={() => openQuestionsPanel(exam.exam_id)} title="Kelola Soal"
                            className={`p-1.5 rounded-lg hover:bg-blue-50 text-blue-500 transition-all ${activeExamId === exam.exam_id ? 'bg-blue-100' : ''}`}>
                            <i className="fas fa-question-circle" />
                          </button>
                          <button onClick={() => openEditExam(exam)} title="Edit"
                            className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 transition-all">
                            <i className="fas fa-edit" />
                          </button>
                          <button onClick={() => deleteExam(exam.exam_id)} title="Hapus"
                            className="p-1.5 rounded-lg hover:bg-red-50 text-red-500 transition-all">
                            <i className="fas fa-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Panel Soal */}
        <div className="dash-card">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-list-ol text-purple-500" />
              {activeExam ? `Soal: ${activeExam.subject}` : 'Soal Ujian'}
              {activeExamId && (
                <span className="bg-purple-100 text-purple-700 text-xs font-bold px-2 py-0.5 rounded-full">{questions.length}</span>
              )}
            </h2>
            {activeExamId && (
              <button onClick={openNewQuestion} className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1">
                <i className="fas fa-plus" /> Tambah Soal
              </button>
            )}
          </div>
          <div className="overflow-y-auto max-h-96">
            {!activeExamId ? (
              <div className="p-8 text-center text-slate-400">
                <i className="fas fa-hand-pointer text-4xl mb-2 block" />Pilih ujian untuk mengelola soal
              </div>
            ) : questions.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                <i className="fas fa-question text-4xl mb-2 block" />Belum ada soal
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {questions.map((q, idx) => (
                  <div key={q.question_id} className="p-4 hover:bg-slate-50 transition-all">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-bold text-slate-400">#{idx + 1}</span>
                          <span className="text-xs font-semibold px-1.5 py-0.5 bg-slate-100 rounded text-slate-600">{q.type}</span>
                          <span className="text-xs text-amber-600">{q.point} poin</span>
                        </div>
                        <p className="text-sm text-slate-700 truncate"
                          dangerouslySetInnerHTML={{ __html: String(q.content).replace(/<[^>]*>/g, ' ').slice(0, 80) + '...' }} />
                      </div>
                      <div className="flex gap-1 flex-shrink-0">
                        <button onClick={() => openEditQuestion(q)}
                          className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 text-xs">
                          <i className="fas fa-edit" />
                        </button>
                        <button onClick={() => deleteQuestion(q.question_id)}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-500 text-xs">
                          <i className="fas fa-trash" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal buat/edit ujian */}
      {showExamModal && (
        <ModalWrapper onClose={() => setShowExamModal(false)} fullScreen>
          <div className="h-full overflow-y-auto p-4 sm:p-6 lg:p-8">
            <div className="mx-auto w-full max-w-5xl">
              <h3 className="text-xl sm:text-2xl font-bold text-slate-800 font-heading mb-1">
                {editExam ? 'Edit Ujian' : 'Buat Ujian Baru'}
              </h3>
              <p className="text-sm text-slate-500 mb-5">
                Atur mapel, kelas, jadwal, dan pengacakan soal dalam satu form.
              </p>
              <div className="space-y-4">

                {/* Mata Pelajaran */}
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                  <select value={examForm.subject}
                    onChange={e => setExamForm(f => ({ ...f, subject: e.target.value }))}
                    className="input-modern">
                    <option value="">-- Pilih Mata Pelajaran --</option>
                    {editExam && examForm.subject && !listMapel.includes(examForm.subject) && (
                      <option value={examForm.subject}>{examForm.subject} (Mapel Lama)</option>
                    )}
                    {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>

                {/* Pilih Kelas multi-checkbox */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-sm font-semibold text-slate-600">
                      Kelas <span className="text-blue-500 font-normal">(bisa pilih lebih dari satu)</span>
                    </label>
                    <div className="flex gap-2">
                      <button type="button"
                        onClick={() => setExamForm(f => ({ ...f, kelasList: [...listKelas] }))}
                        className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold">
                        Semua
                      </button>
                      <button type="button"
                        onClick={() => setExamForm(f => ({ ...f, kelasList: [] }))}
                        className="text-xs px-2 py-1 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200 font-semibold">
                        Reset
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                    {listKelas.map(k => {
                      const checked = examForm.kelasList.includes(k);
                      return (
                        <label key={k} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer border-2 transition-all text-sm font-semibold select-none ${checked ? 'bg-blue-500 border-blue-500 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300 hover:bg-blue-50'
                          }`}>
                          <input type="checkbox" checked={checked} className="sr-only" onChange={() => toggleKelasExam(k)} />
                          {checked && <i className="fas fa-check text-xs" />}
                          {k}
                        </label>
                      );
                    })}
                  </div>
                  {examForm.kelasList.length > 0 && (
                    <p className="text-xs text-blue-600 mt-1.5 font-medium">
                      <i className="fas fa-users mr-1" />
                      Ujian untuk: <strong>{examForm.kelasList.join(', ')}</strong>
                    </p>
                  )}
                </div>

                {/* Waktu Mulai & Selesai */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Waktu Mulai</label>
                    <input type="datetime-local" value={examForm.date}
                      onChange={e => setExamForm(f => ({ ...f, date: e.target.value }))}
                      className="input-modern" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Waktu Selesai</label>
                    <input type="datetime-local" value={examForm.endDate}
                      onChange={e => setExamForm(f => ({ ...f, endDate: e.target.value }))}
                      className="input-modern" />
                  </div>
                </div>

                {/* Durasi & Kunci Token */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Durasi (menit)</label>
                    <input type="number" value={safeDuration}
                      onChange={e => {
                        const parsed = Number.parseInt(e.target.value, 10);
                        setExamForm(f => ({ ...f, duration: Number.isFinite(parsed) && parsed > 0 ? parsed : 1 }));
                      }}
                      className="input-modern" min={1} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Kunci Token (Rahasia)</label>
                    <input type="text" value={examForm.pin}
                      onChange={e => setExamForm(f => ({ ...f, pin: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))}
                      className="input-modern" placeholder="Opsional, otomatis bila kosong"
                      style={{ userSelect: 'text' } as React.CSSProperties} />
                    <p className="text-[11px] text-slate-400 mt-1">
                      Sistem menghasilkan PIN dinamis 6 karakter tiap 15 menit dari kunci ini.
                    </p>
                  </div>
                </div>

                {/* Acak Soal */}
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-2">Acak Soal</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                    {(['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai'] as const).map(t => (
                      <label key={t} className="flex items-center gap-2 cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <input type="checkbox"
                          checked={(examForm.shuffleConfig as ShuffleConfig)?.[t] || false}
                          onChange={e => setExamForm(f => ({
                            ...f, shuffleConfig: { ...(f.shuffleConfig as ShuffleConfig), [t]: e.target.checked }
                          }))} />
                        <span className="text-sm text-slate-600">{t}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Tombol */}
              <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
                <button onClick={() => setShowExamModal(false)}
                  className="w-full sm:flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">
                  Batal
                </button>
                <button onClick={saveExam} disabled={saving}
                  className="w-full sm:flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                  {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> Simpan</>}
                </button>
              </div>
            </div>
          </div>
        </ModalWrapper>
      )}

      {/* Modal soal */}
      {showQModal && (
        <ModalWrapper onClose={() => setShowQModal(false)}>
          <div className="p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-4">
              {editQ ? 'Edit Soal' : 'Tambah Soal'}
            </h3>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Tipe Soal</label>
                  <select value={qForm.type}
                    onChange={e => setQForm(f => ({ ...f, type: e.target.value as Question['type'] }))}
                    className="input-modern">
                    <option value="PG">Pilihan Ganda</option>
                    <option value="PG_KOMPLEKS">PG Kompleks</option>
                    <option value="BS">Benar/Salah</option>
                    <option value="JODOH">Menjodohkan</option>
                    <option value="Esai">Esai</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Bobot Nilai</label>
                  <input type="number" value={qForm.point}
                    onChange={e => setQForm(f => ({ ...f, point: e.target.value }))}
                    className="input-modern" min={1} placeholder="Isi bobot nilai" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Isi Soal</label>
                <textarea value={String(qForm.content || '')}
                  onChange={e => setQForm(f => ({ ...f, content: e.target.value }))}
                  rows={4} className="w-full input-modern resize-y" placeholder="Tulis isi soal di sini..."
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              {(qForm.type === 'PG' || qForm.type === 'PG_KOMPLEKS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    Opsi Jawaban <span className="text-slate-400 font-normal">(satu per baris)</span>
                  </label>
                  <textarea
                    value={Array.isArray(qForm.options) ? (qForm.options as string[]).join('\n') : ''}
                    onChange={e => setQForm(f => ({ ...f, options: e.target.value.split('\n') }))}
                    rows={4} className="w-full input-modern resize-y"
                    placeholder={'Opsi A\nOpsi B\nOpsi C\nOpsi D\nOpsi E'}
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}
              {(qForm.type === 'PG' || qForm.type === 'PG_KOMPLEKS' || qForm.type === 'BS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Kunci Jawaban</label>
                  <input type="text" value={String(qForm.correct_answer || '')}
                    onChange={e => setQForm(f => ({ ...f, correct_answer: e.target.value }))}
                    className="input-modern"
                    placeholder='PG: teks/huruf (A-E) | BS: {"0":"Benar","1":"Salah"}'
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={qForm.is_required !== false}
                  onChange={e => setQForm(f => ({ ...f, is_required: e.target.checked }))} />
                <span className="text-sm text-slate-600 font-medium">Wajib dijawab</span>
              </label>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowQModal(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">
                Batal
              </button>
              <button onClick={saveQuestion} disabled={saving}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : 'Simpan'}
              </button>
            </div>
          </div>
        </ModalWrapper>
      )}
    </div>
  );
}
