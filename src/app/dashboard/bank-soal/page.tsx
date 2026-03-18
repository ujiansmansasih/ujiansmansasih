'use client';
import { useEffect, useState, useCallback } from 'react';
import { SessionUser } from '@/types';

interface BankQuestion {
  id: string;
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  image_url: string;
  options: unknown;
  correct_answer: string;
  is_required: boolean;
  point: number;
  tags: string[];
  created_by: string;
  created_at: string;
}

interface Exam {
  exam_id: string;
  subject: string;
  kelas: string;
}

const TYPE_LABELS: Record<string, string> = {
  PG: 'Pilihan Ganda',
  PG_KOMPLEKS: 'PG Kompleks',
  BS: 'Benar/Salah',
  JODOH: 'Menjodohkan',
  Esai: 'Esai',
};

const TYPE_COLORS: Record<string, string> = {
  PG: 'bg-blue-100 text-blue-700',
  PG_KOMPLEKS: 'bg-purple-100 text-purple-700',
  BS: 'bg-green-100 text-green-700',
  JODOH: 'bg-indigo-100 text-indigo-700',
  Esai: 'bg-amber-100 text-amber-700',
};

export default function BankSoalPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [listKelas, setListKelas] = useState<string[]>([]);

  // Filter
  const [filterSubject, setFilterSubject] = useState('Bahasa Indonesia');
  const [filterKelas, setFilterKelas] = useState('');
  const [filterType, setFilterType] = useState('');
  const [search, setSearch] = useState('');

  // Modal tambah/edit
  const [showModal, setShowModal] = useState(false);
  const [editQ, setEditQ] = useState<BankQuestion | null>(null);
  const [form, setForm] = useState({
    subject: 'Bahasa Indonesia', kelas: 'X', type: 'PG',
    content: '', image: '', options: '', correct: '',
    isRequired: true, point: 10, tags: '',
  });
  const [saving, setSaving] = useState(false);

  // Import ke ujian
  const [showImport, setShowImport] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedExam, setSelectedExam] = useState('');
  const [importing, setImporting] = useState(false);

  // Preview
  const [previewQ, setPreviewQ] = useState<BankQuestion | null>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    loadQuestions(s, 'Bahasa Indonesia', '', '');
    fetch('/api/config').then(r => r.json()).then(d => {
      setListMapel(d.listMapel || []);
      setListKelas(d.listKelas || []);
    });
    fetch(`/api/exams?userID=${s.userID}&token=${s.token}`)
      .then(r => r.json()).then(setExams);
  }, []);

  const loadQuestions = useCallback(async (
    s: SessionUser, subject: string, kelas: string, type: string
  ) => {
    setLoading(true);
    const params = new URLSearchParams({
      userID: s.userID, token: s.token,
      subject, kelas, type,
    });
    const res = await fetch(`/api/question-bank?${params}`);
    const data = await res.json();
    setQuestions(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  function applyFilter() {
    if (!session) return;
    loadQuestions(session, filterSubject, filterKelas, filterType);
  }

  function openNew() {
    setEditQ(null);
    setForm({
      subject: filterSubject || 'Bahasa Indonesia',
      kelas: filterKelas || 'X',
      type: 'PG', content: '', image: '', options: '',
      correct: '', isRequired: true, point: 10, tags: '',
    });
    setShowModal(true);
  }

  function openEdit(q: BankQuestion) {
    setEditQ(q);
    const opts = Array.isArray(q.options)
      ? (q.options as string[]).join('\n')
      : String(q.options || '');
    setForm({
      subject: q.subject, kelas: q.kelas, type: q.type,
      content: q.content, image: q.image_url || '',
      options: opts, correct: q.correct_answer,
      isRequired: q.is_required, point: q.point,
      tags: (q.tags || []).join(', '),
    });
    setShowModal(true);
  }

  async function save() {
    if (!session) return;
    setSaving(true);

    let parsedOptions: unknown = [];
    if (form.type === 'PG' || form.type === 'PG_KOMPLEKS') {
      parsedOptions = form.options.split('\n').map(o => o.trim()).filter(Boolean);
    } else if (form.type === 'BS') {
      parsedOptions = form.options.split('\n').map(o => o.trim()).filter(Boolean);
    } else if (form.type === 'JODOH') {
      try { parsedOptions = JSON.parse(form.options); } catch { parsedOptions = []; }
    }

    const payload = {
      userID: session.userID, token: session.token,
      subject: form.subject, kelas: form.kelas, type: form.type,
      content: form.content, image: form.image,
      options: parsedOptions, correct: form.correct,
      isRequired: form.isRequired, point: form.point,
      tags: form.tags.split(',').map(t => t.trim()).filter(Boolean),
      ...(editQ ? { bankId: editQ.bank_id } : {}),
    };

    const method = editQ ? 'PUT' : 'POST';
    const res = await fetch('/api/question-bank', {
      method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();

    if (data.success) {
      setShowModal(false);
      loadQuestions(session, filterSubject, filterKelas, filterType);
    } else {
      alert(data.message);
    }
    setSaving(false);
  }

  async function deleteQ(bankId: string) {
    if (!session || !confirm('Hapus soal ini dari bank soal?')) return;
    await fetch('/api/question-bank', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID, token: session.token, bankId }),
    });
    loadQuestions(session, filterSubject, filterKelas, filterType);
  }

  async function importToExam() {
    if (!session || !selectedExam || selectedIds.size === 0) return;
    setImporting(true);
    const res = await fetch('/api/question-bank/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userID: session.userID, token: session.token,
        examId: selectedExam, bankIds: Array.from(selectedIds),
      }),
    });
    const data = await res.json();
    if (data.success) {
      alert(`✅ ${data.imported} soal berhasil diimport ke ujian!`);
      setShowImport(false);
      setSelectedIds(new Set());
      setSelectedExam('');
    } else {
      alert('Gagal: ' + data.message);
    }
    setImporting(false);
  }

  function toggleSelect(bankId: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(bankId)) next.delete(bankId);
      else next.add(bankId);
      return next;
    });
  }

  function selectAll() {
    if (selectedIds.size === filtered.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map(q => q.bank_id)));
    }
  }

  function stripHtml(str: string) {
    return String(str || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const filtered = questions.filter(q =>
    search === '' ||
    stripHtml(q.content).toLowerCase().includes(search.toLowerCase()) ||
    q.type.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6 fade-in">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading">Bank Soal</h1>
          <p className="text-slate-500 text-sm">Kelola dan gunakan kembali soal untuk berbagai ujian</p>
        </div>
        <div className="flex items-center gap-2">
          {selectedIds.size > 0 && (
            <button onClick={() => setShowImport(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-500 text-white font-semibold text-sm hover:bg-green-600 transition-all">
              <i className="fas fa-file-import" /> Import {selectedIds.size} Soal ke Ujian
            </button>
          )}
          <button onClick={openNew} className="btn-primary flex items-center gap-2 px-5">
            <i className="fas fa-plus" /> Tambah Soal
          </button>
        </div>
      </div>

      {/* Info */}
      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-start gap-3">
        <i className="fas fa-lightbulb text-blue-500 mt-0.5" />
        <div className="text-sm text-blue-700">
          <strong>Bank Soal</strong> berisi kumpulan soal siap pakai yang bisa digunakan berulang kali.
          Centang soal yang diinginkan lalu klik <strong>Import ke Ujian</strong> untuk menambahkan ke ujian tertentu.
          Tersedia <strong>16 soal referensi Bahasa Indonesia</strong> kelas X.
        </div>
      </div>

      {/* Filter */}
      <div className="dash-card p-5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Mata Pelajaran</label>
            <select value={filterSubject} onChange={e => setFilterSubject(e.target.value)} className="input-modern text-sm">
              <option value="">Semua Mapel</option>
              {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Kelas</label>
            <select value={filterKelas} onChange={e => setFilterKelas(e.target.value)} className="input-modern text-sm">
              <option value="">Semua Kelas</option>
              {listKelas.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Tipe Soal</label>
            <select value={filterType} onChange={e => setFilterType(e.target.value)} className="input-modern text-sm">
              <option value="">Semua Tipe</option>
              {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="flex items-end">
            <button onClick={applyFilter}
              className="w-full btn-primary py-2.5 text-sm flex items-center justify-center gap-2">
              <i className="fas fa-filter" /> Filter
            </button>
          </div>
        </div>
      </div>

      {/* Tabel soal */}
      <div className="dash-card">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-database text-purple-500" /> Daftar Soal
              <span className="bg-purple-100 text-purple-700 text-xs font-bold px-2 py-0.5 rounded-full">
                {filtered.length}
              </span>
            </h2>
            {filtered.length > 0 && (
              <button onClick={selectAll}
                className="text-xs px-3 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                {selectedIds.size === filtered.length ? 'Batal Semua' : 'Pilih Semua'}
              </button>
            )}
          </div>
          <input type="text" placeholder="Cari soal..." value={search}
            onChange={e => setSearch(e.target.value)}
            className="input-modern w-52 text-sm"
            style={{ userSelect: 'text' } as React.CSSProperties} />
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-400">
            <i className="fas fa-circle-notch fa-spin text-3xl mb-3 block" />
            Memuat bank soal...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <i className="fas fa-database text-5xl mb-3 block opacity-30" />
            <p className="font-medium">Belum ada soal</p>
            <p className="text-sm mt-1">Tambah soal baru atau ubah filter</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((q, idx) => (
              <div key={q.bank_id}
                className={`p-4 hover:bg-slate-50 transition-all ${selectedIds.has(q.bank_id) ? 'bg-blue-50' : ''}`}>
                <div className="flex items-start gap-3">
                  {/* Checkbox */}
                  <input type="checkbox" checked={selectedIds.has(q.bank_id)}
                    onChange={() => toggleSelect(q.bank_id)}
                    className="mt-1 w-4 h-4 accent-blue-500 cursor-pointer flex-shrink-0" />

                  {/* Nomor */}
                  <span className="text-xs font-bold text-slate-400 mt-0.5 flex-shrink-0 w-6">
                    {idx + 1}
                  </span>

                  {/* Konten */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className={`badge text-xs ${TYPE_COLORS[q.type] || 'bg-slate-100 text-slate-600'}`}>
                        {TYPE_LABELS[q.type] || q.type}
                      </span>
                      <span className="text-xs text-slate-400">{q.subject} · Kelas {q.kelas}</span>
                      <span className="text-xs text-amber-600 font-semibold">{q.point} poin</span>
                      {q.created_by === 'system' && (
                        <span className="text-xs px-2 py-0.5 bg-green-50 text-green-600 rounded-full font-semibold">
                          <i className="fas fa-star text-yellow-400 mr-1" />Referensi
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed line-clamp-2">
                      {stripHtml(q.content)}
                    </p>
                    {Array.isArray(q.options) && (q.options as unknown[]).length > 0 && q.type === 'PG' && (
                      <div className="flex gap-2 mt-2 flex-wrap">
                        {(q.options as string[]).slice(0, 3).map((opt, i) => (
                          <span key={i} className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                            {['A','B','C'][i]}. {stripHtml(String(opt)).slice(0, 20)}...
                          </span>
                        ))}
                        {(q.options as string[]).length > 3 && (
                          <span className="text-xs text-slate-400">+{(q.options as string[]).length - 3} lagi</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Aksi */}
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button onClick={() => setPreviewQ(q)}
                      className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-500 transition-all" title="Preview">
                      <i className="fas fa-eye text-xs" />
                    </button>
                    <button onClick={() => openEdit(q)}
                      className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 transition-all" title="Edit">
                      <i className="fas fa-edit text-xs" />
                    </button>
                    {q.created_by !== 'system' && (
                      <button onClick={() => deleteQ(q.bank_id)}
                        className="p-1.5 rounded-lg hover:bg-red-50 text-red-500 transition-all" title="Hapus">
                        <i className="fas fa-trash text-xs" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Modal Tambah/Edit Soal ── */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-6 overflow-y-auto">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-6 mb-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-4">
              {editQ ? 'Edit Soal Bank' : 'Tambah Soal ke Bank'}
            </h3>
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                  <select value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} className="input-modern">
                    {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Kelas</label>
                  <select value={form.kelas} onChange={e => setForm(f => ({ ...f, kelas: e.target.value }))} className="input-modern">
                    {listKelas.map(k => <option key={k} value={k}>{k}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Tipe Soal</label>
                  <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))} className="input-modern">
                    {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Isi Soal</label>
                <textarea value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
                  rows={4} className="w-full input-modern resize-y" placeholder="Tulis isi soal..."
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>

              {(form.type === 'PG' || form.type === 'PG_KOMPLEKS' || form.type === 'BS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    Opsi Jawaban (satu per baris)
                  </label>
                  <textarea value={form.options} onChange={e => setForm(f => ({ ...f, options: e.target.value }))}
                    rows={5} className="w-full input-modern resize-y"
                    placeholder={form.type === 'BS' ? 'Pernyataan 1\nPernyataan 2\n...' : 'Opsi A\nOpsi B\nOpsi C\nOpsi D\nOpsi E'}
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              {form.type === 'JODOH' && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    Pasangan JSON <span className="text-slate-400 font-normal">(format: [{'{'}q:"...",a:"..."{'}'}, ...])</span>
                  </label>
                  <textarea value={form.options} onChange={e => setForm(f => ({ ...f, options: e.target.value }))}
                    rows={4} className="w-full input-modern resize-y font-mono text-xs"
                    placeholder={'[{"q":"Pertanyaan 1","a":"Jawaban 1"},{"q":"Pertanyaan 2","a":"Jawaban 2"}]'}
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              {(form.type === 'PG' || form.type === 'PG_KOMPLEKS' || form.type === 'BS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Kunci Jawaban</label>
                  <input type="text" value={form.correct} onChange={e => setForm(f => ({ ...f, correct: e.target.value }))}
                    className="input-modern" placeholder="PG: teks/huruf A-E | BS: {&quot;0&quot;:&quot;Benar&quot;,&quot;1&quot;:&quot;Salah&quot;}"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Bobot Nilai</label>
                  <input type="number" value={form.point} onChange={e => setForm(f => ({ ...f, point: parseFloat(e.target.value) }))}
                    className="input-modern" min={1} />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Tags (pisah koma)</label>
                  <input type="text" value={form.tags} onChange={e => setForm(f => ({ ...f, tags: e.target.value }))}
                    className="input-modern" placeholder="teks, ejaan, kosakata"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowModal(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">
                Batal
              </button>
              <button onClick={save} disabled={saving}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50">
                {saving ? <i className="fas fa-circle-notch fa-spin" /> : 'Simpan ke Bank'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Import ke Ujian ── */}
      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowImport(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-2 flex items-center gap-2">
              <i className="fas fa-file-import text-green-500" /> Import Soal ke Ujian
            </h3>
            <p className="text-slate-500 text-sm mb-5">
              <strong>{selectedIds.size} soal</strong> dipilih. Pilih ujian tujuan:
            </p>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Pilih Ujian</label>
                <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)} className="input-modern">
                  <option value="">-- Pilih Ujian --</option>
                  {exams.map(e => (
                    <option key={e.exam_id} value={e.exam_id}>{e.subject} — {e.kelas}</option>
                  ))}
                </select>
              </div>

              {/* Preview soal terpilih */}
              <div className="bg-slate-50 rounded-xl p-3 max-h-40 overflow-y-auto">
                <p className="text-xs font-semibold text-slate-500 mb-2">Soal yang akan diimport:</p>
                {Array.from(selectedIds).map(id => {
                  const q = questions.find(q => q.bank_id === id);
                  if (!q) return null;
                  return (
                    <div key={id} className="text-xs text-slate-600 py-1 border-b border-slate-100 last:border-0">
                      <span className={`badge mr-2 ${TYPE_COLORS[q.type]}`}>{q.type}</span>
                      {stripHtml(q.content).slice(0, 60)}...
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowImport(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">
                Batal
              </button>
              <button onClick={importToExam} disabled={!selectedExam || importing}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                {importing
                  ? <><i className="fas fa-circle-notch fa-spin" /> Mengimport...</>
                  : <><i className="fas fa-check" /> Import Sekarang</>
                }
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Preview Soal ── */}
      {previewQ && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setPreviewQ(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-eye text-blue-500" /> Preview Soal
              </h3>
              <button onClick={() => setPreviewQ(null)} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
                <i className="fas fa-times" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <span className={`badge ${TYPE_COLORS[previewQ.type]}`}>{TYPE_LABELS[previewQ.type]}</span>
                <span className="text-xs text-slate-400">{previewQ.subject} · Kelas {previewQ.kelas}</span>
                <span className="text-xs text-amber-600 font-semibold">{previewQ.point} poin</span>
              </div>

              <div className="text-sm text-slate-700 leading-relaxed p-4 bg-slate-50 rounded-xl"
                dangerouslySetInnerHTML={{ __html: previewQ.content }} />

              {Array.isArray(previewQ.options) && (previewQ.options as unknown[]).length > 0 && (
                <div className="space-y-2">
                  {previewQ.type === 'JODOH' ? (
                    (previewQ.options as Array<{q:string;a:string}>).map((pair, i) => (
                      <div key={i} className="flex items-center gap-3 text-sm">
                        <span className="flex-1 bg-blue-50 p-2 rounded-lg text-blue-800">{pair.q}</span>
                        <i className="fas fa-arrow-right text-slate-400" />
                        <span className="flex-1 bg-green-50 p-2 rounded-lg text-green-800">{pair.a}</span>
                      </div>
                    ))
                  ) : (
                    (previewQ.options as string[]).map((opt, i) => {
                      const letters = ['A','B','C','D','E'];
                      const isKey = stripHtml(String(opt)).toLowerCase() === stripHtml(previewQ.correct_answer).toLowerCase();
                      return (
                        <div key={i} className={`flex items-center gap-3 p-3 rounded-xl border-2 text-sm ${isKey ? 'border-green-400 bg-green-50' : 'border-slate-200'}`}>
                          <span className={`font-bold flex-shrink-0 ${isKey ? 'text-green-600' : 'text-blue-500'}`}>{letters[i]}</span>
                          <span dangerouslySetInnerHTML={{ __html: String(opt) }} />
                          {isKey && <i className="fas fa-check-circle text-green-500 ml-auto" />}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {previewQ.type === 'Esai' && (
                <div className="p-3 bg-amber-50 rounded-xl text-sm text-amber-700 italic">
                  Soal esai — dinilai manual oleh guru
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}