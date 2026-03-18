'use client';
// src/app/dashboard/exams/page.tsx

import { useEffect, useState, useCallback } from 'react';
import { SessionUser, Exam, Question, ShuffleConfig } from '@/types';

const EMPTY_EXAM = {
  subject: '', kelasList: [] as string[], date: '', endDate: '',
  duration: 60, pin: '', shuffleConfig: {
    PG: false, PG_KOMPLEKS: false, BS: false, JODOH: false, Esai: false
  } as ShuffleConfig,
};

export default function ExamsPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [listMapel, setListMapel] = useState<string[]>([]);

  // Modal ujian
  const [showExamModal, setShowExamModal] = useState(false);
  const [editExam, setEditExam] = useState<Exam | null>(null);
  const [examForm, setExamForm] = useState(EMPTY_EXAM);
  const [saving, setSaving] = useState(false);

  // Panel soal
  const [activeExamId, setActiveExamId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [showQModal, setShowQModal] = useState(false);
  const [editQ, setEditQ] = useState<Partial<Question> | null>(null);
  const [qForm, setQForm] = useState<Partial<Question>>({
    type: 'PG', content: '', options: [], correct_answer: '', is_required: true, point: 10
  });

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    loadExams(s);
    fetch('/api/config').then(r => r.json()).then(d => {
      setListKelas(d.listKelas || []);
      setListMapel(d.listMapel || []);
    });
  }, []);

  const loadExams = useCallback(async (s: SessionUser) => {
    setLoading(true);
    const res = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setExams(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  const loadQuestions = async (examId: string, s: SessionUser) => {
    const res = await fetch(`/api/questions?examID=${examId}&userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setQuestions(Array.isArray(data) ? data : []);
  };

  // ── Toggle kelas di form ──────────────────────────────────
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
    // Kelas bisa berupa string tunggal atau dipisah koma
    const kelasList = String(exam.kelas || '')
      .split(',').map(k => k.trim()).filter(Boolean);
    setExamForm({
      subject: exam.subject,
      kelasList,
      date: exam.start_date?.slice(0, 16) || '',
      endDate: exam.end_date?.slice(0, 16) || '',
      duration: exam.duration,
      pin: exam.pin,
      shuffleConfig: exam.shuffle_config || {
        PG: false, PG_KOMPLEKS: false, BS: false, JODOH: false, Esai: false
      },
    });
    setShowExamModal(true);
  }

  async function saveExam() {
    if (!session) return;
    if (!examForm.subject) { alert('Mata pelajaran wajib dipilih.'); return; }
    if (examForm.kelasList.length === 0) { alert('Pilih minimal satu kelas.'); return; }
    if (!examForm.date || !examForm.endDate) { alert('Waktu mulai dan selesai wajib diisi.'); return; }
    if (!examForm.pin) { alert('PIN ujian wajib diisi.'); return; }

    setSaving(true);

    // Gabungkan kelas menjadi string dipisah koma
    const kelasGabung = examForm.kelasList.join(',');

    const payload = {
      userID: session.userID, token: session.token,
      subject: examForm.subject,
      kelas: kelasGabung,
      date: examForm.date,
      endDate: examForm.endDate,
      duration: examForm.duration,
      pin: examForm.pin,
      shuffleConfig: examForm.shuffleConfig,
      ...(editExam ? { examId: editExam.exam_id } : {}),
    };

    const method = editExam ? 'PUT' : 'POST';
    const res = await fetch('/api/exams', {
      method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();

    if (data.success) {
      setShowExamModal(false);
      loadExams(session);
    } else {
      alert(data.message || 'Gagal menyimpan ujian.');
    }
    setSaving(false);
  }

  async function deleteExam(examId: string) {
    if (!session || !confirm('Hapus ujian ini? Semua soal dan respons akan ikut terhapus.')) return;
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
    setQForm({ type: 'PG', content: '', options: [], correct_answer: '', is_required: true, point: 10 });
    setShowQModal(true);
  }

  function openEditQuestion(q: Question) {
    setEditQ(q);
    setQForm({ ...q });
    setShowQModal(true);
  }

  async function saveQuestion() {
    if (!session || !activeExamId) return;
    setSaving(true);
    const payload = {
      userID: session.userID, token: session.token,
      examId: activeExamId,
      ...qForm,
      questionId: editQ ? (editQ as Question).question_id : undefined,
    };
    const method = editQ ? 'PUT' : 'POST';
    const res = await fetch('/api/questions', {
      method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) {
      setShowQModal(false);
      loadQuestions(activeExamId, session);
    } else alert(data.message);
    setSaving(false);
  }

  async function deleteQuestion(questionId: string) {
    if (!session || !activeExamId || !confirm('Hapus soal ini?')) return;
    await fetch('/api/questions', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID, token: session.token, questionId }),
    });
    loadQuestions(activeExamId, session);
  }

  const statusBadge = (status: string) => ({
    'Aktif': 'bg-green-100 text-green-700',
    'Non-Aktif': 'bg-slate-100 text-slate-600',
    'Completed': 'bg-blue-100 text-blue-700',
  }[status] || 'bg-slate-100 text-slate-600');

  const activeExam = exams.find(e => e.exam_id === activeExamId);

  return (
    <div className="space-y-6 fade-in">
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
                  <tr>
                    <th>Mata Pelajaran</th>
                    <th>Kelas</th>
                    <th>Status</th>
                    <th>PIN</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {exams.map(exam => (
                    <tr key={exam.exam_id} className={activeExamId === exam.exam_id ? 'bg-blue-50' : ''}>
                      <td>
                        <div className="font-semibold text-slate-800 text-sm">{exam.subject}</div>
                        <div className="text-xs text-slate-400">{exam.duration} menit</div>
                      </td>
                      <td>
                        {/* Tampilkan kelas sebagai badge */}
                        <div className="flex flex-wrap gap-1">
                          {String(exam.kelas || '').split(',').map(k => k.trim()).filter(Boolean).map(k => (
                            <span key={k} className="text-xs bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-semibold">
                              {k}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${statusBadge(exam.status)}`}>{exam.status}</span>
                      </td>
                      <td>
                        <code className="bg-slate-100 px-2 py-1 rounded text-xs font-mono">{exam.pin}</code>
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
                <span className="bg-purple-100 text-purple-700 text-xs font-bold px-2 py-0.5 rounded-full">
                  {questions.length}
                </span>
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
                <i className="fas fa-hand-pointer text-4xl mb-2 block" />
                Pilih ujian untuk mengelola soal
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
                          className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 text-xs transition-all">
                          <i className="fas fa-edit" />
                        </button>
                        <button onClick={() => deleteQuestion(q.question_id)}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-500 text-xs transition-all">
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

      {/* ── Modal Ujian ── */}
      {showExamModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-6 overflow-y-auto">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowExamModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 mb-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-4">
              {editExam ? 'Edit Ujian' : 'Buat Ujian Baru'}
            </h3>
            <div className="space-y-4">

              {/* Mata Pelajaran */}
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                <select value={examForm.subject}
                  onChange={e => setExamForm(f => ({ ...f, subject: e.target.value }))}
                  className="input-modern">
                  <option value="">-- Pilih Mata Pelajaran --</option>
                  {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>

              {/* Pilih Kelas (multi-checkbox) */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-semibold text-slate-600">
                    Kelas
                    <span className="text-blue-500 font-normal ml-1">(bisa pilih lebih dari satu)</span>
                  </label>
                  <div className="flex gap-2">
                    <button type="button"
                      onClick={() => setExamForm(f => ({ ...f, kelasList: [...listKelas] }))}
                      className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold transition-all">
                      Semua
                    </button>
                    <button type="button"
                      onClick={() => setExamForm(f => ({ ...f, kelasList: [] }))}
                      className="text-xs px-2 py-1 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200 font-semibold transition-all">
                      Reset
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  {listKelas.map(k => {
                    const checked = examForm.kelasList.includes(k);
                    return (
                      <label key={k}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer border-2 transition-all text-sm font-semibold select-none ${
                          checked
                            ? 'bg-blue-500 border-blue-500 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300 hover:bg-blue-50'
                        }`}>
                        <input type="checkbox" checked={checked} className="sr-only"
                          onChange={() => toggleKelasExam(k)} />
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

              {/* Waktu */}
              <div className="grid grid-cols-2 gap-3">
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

              {/* Durasi & PIN */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Durasi (menit)</label>
                  <input type="number" value={examForm.duration}
                    onChange={e => setExamForm(f => ({ ...f, duration: parseInt(e.target.value) }))}
                    className="input-modern" min={1} />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">PIN Ujian</label>
                  <input type="text" value={examForm.pin}
                    onChange={e => setExamForm(f => ({ ...f, pin: e.target.value }))}
                    className="input-modern" placeholder="Contoh: 12345"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              </div>

              {/* Acak Soal */}
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-2">Acak Soal</label>
                <div className="flex flex-wrap gap-3">
                  {(['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai'] as const).map(t => (
                    <label key={t} className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox"
                        checked={(examForm.shuffleConfig as ShuffleConfig)?.[t] || false}
                        onChange={e => setExamForm(f => ({
                          ...f,
                          shuffleConfig: { ...(f.shuffleConfig as ShuffleConfig), [t]: e.target.checked }
                        }))}
                      />
                      <span className="text-sm text-slate-600">{t}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowExamModal(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">
                Batal
              </button>
              <button onClick={saveExam} disabled={saving}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                {saving
                  ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>
                  : <><i className="fas fa-save" /> Simpan</>
                }
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Soal ── */}
      {showQModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-6 overflow-y-auto">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowQModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 mb-6">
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
                    onChange={e => setQForm(f => ({ ...f, point: parseFloat(e.target.value) }))}
                    className="input-modern" min={1} />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Isi Soal</label>
                <textarea value={String(qForm.content || '')}
                  onChange={e => setQForm(f => ({ ...f, content: e.target.value }))}
                  rows={4} className="w-full input-modern resize-y"
                  placeholder="Tulis isi soal di sini..."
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
        </div>
      )}
    </div>
  );
}