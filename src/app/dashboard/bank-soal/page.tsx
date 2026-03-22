'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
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

interface Exam { exam_id: string; subject: string; kelas: string; }

const TYPE_LABELS: Record<string, string> = {
  PG: 'Pilihan Ganda', PG_KOMPLEKS: 'PG Kompleks',
  BS: 'Benar/Salah', JODOH: 'Menjodohkan', Esai: 'Esai',
};
const TYPE_COLORS: Record<string, string> = {
  PG: 'bg-blue-100 text-blue-700', PG_KOMPLEKS: 'bg-purple-100 text-purple-700',
  BS: 'bg-green-100 text-green-700', JODOH: 'bg-indigo-100 text-indigo-700',
  Esai: 'bg-amber-100 text-amber-700',
};

interface FormState {
  subject: string; kelasList: string[]; type: string;
  content: string; image: string; options: string;
  correct: string; isRequired: boolean; point: number; tags: string;
}

function parseBSCorrectAnswer(raw: string): Record<number, 'Benar' | 'Salah'> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<number, 'Benar' | 'Salah'> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const idx = Number(k);
      if (!Number.isInteger(idx) || idx < 0) continue;
      if (v === 'Benar' || v === 'Salah') result[idx] = v;
    }
    return result;
  } catch {
    return {};
  }
}

const EMPTY_FORM: FormState = {
  subject: 'Bahasa Indonesia', kelasList: [], type: 'PG',
  content: '', image: '', options: '', correct: '',
  isRequired: true, point: 10, tags: '',
};

// ── Modal wrapper — selalu muncul dari atas ───────────────
function ModalBox({ onClose, children, maxWidth = 'max-w-2xl' }: {
  onClose: () => void; children: React.ReactNode; maxWidth?: string;
}) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className={`relative mx-auto my-6 w-full ${maxWidth} px-4`}>
        <div className="relative bg-white rounded-2xl shadow-2xl">
          {children}
        </div>
      </div>
    </div>
  );
}

export default function BankSoalPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [listKelas, setListKelas] = useState<string[]>([]);

  const [filterSubject, setFilterSubject] = useState('Tryout');
  const [filterKelas, setFilterKelas] = useState('');
  const [filterType, setFilterType] = useState('');
  const [search, setSearch] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [editQ, setEditQ] = useState<BankQuestion | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [jodohPairs, setJodohPairs] = useState<Array<{ q: string; a: string }>>([
    { q: '', a: '' }, { q: '', a: '' }, { q: '', a: '' },
  ]);
  const [bsAnswerMap, setBsAnswerMap] = useState<Record<number, 'Benar' | 'Salah'>>({});

  const [showImport, setShowImport] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkEditIds, setBulkEditIds] = useState<string[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [importing, setImporting] = useState(false);

  const [previewQ, setPreviewQ] = useState<BankQuestion | null>(null);

  const [showImportExcel, setShowImportExcel] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null);
  const excelFileRef = useRef<HTMLInputElement>(null);
  const wordFileRef = useRef<HTMLInputElement>(null);
  const [showImportWord, setShowImportWord] = useState(false);
  const [importingWord, setImportingWord] = useState(false);
  const [wordSubject, setWordSubject] = useState('');
  const [wordKelas, setWordKelas] = useState('');
  const [wordResult, setWordResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null);
  const [excelSheetTypes, setExcelSheetTypes] = useState<string[]>(['PG']);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadImageInfo, setUploadImageInfo] = useState<{
    originalKB: number;
    compressedKB: number;
    savingPct: number;
    width: number;
    height: number;
  } | null>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);

  // FIX #3: State untuk toggle collapse per mata pelajaran
  const [collapsedMapel, setCollapsedMapel] = useState<Set<string>>(new Set());

  // FITUR BARU: Download Word per mata pelajaran
  const [downloadingWord, setDownloadingWord] = useState<string | null>(null); // mapel yg sedang didownload

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    void loadQuestions(s, 'Bahasa Indonesia', '', '');

    async function loadInitialData() {
      try {
        const cfgRes = await fetch('/api/config');
        const cfg = await cfgRes.json();
        setListMapel(cfg.listMapel || []);
        setListKelas(cfg.listKelas || []);
      } catch {
        setListMapel([]);
        setListKelas([]);
      }
      await reloadExams(s);
    }

    void loadInitialData();
  }, []);

  const loadQuestions = useCallback(async (s: SessionUser, subject: string, kelas: string, type: string) => {
    setLoading(true);
    const params = new URLSearchParams({ userID: s.userID, token: s.token, subject, kelas, type });
    const res = await fetch(`/api/question-bank?${params}`);
    const data = await res.json();
    setQuestions(Array.isArray(data) ? data : []);
    setLoading(false);
  }, []);

  const reloadExams = useCallback(async (s: SessionUser) => {
    try {
      const res = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
      const data = await res.json();
      setExams(Array.isArray(data) ? data : []);
    } catch {
      setExams([]);
    }
  }, []);

  function applyFilter() {
    if (session) loadQuestions(session, filterSubject, filterKelas, filterType);
  }

  function openNew() {
    setEditQ(null);
    setBulkEditIds([]);
    setForm({ ...EMPTY_FORM, subject: filterSubject || 'Tryout', kelasList: filterKelas ? [filterKelas] : [] });
    setJodohPairs([{ q: '', a: '' }, { q: '', a: '' }, { q: '', a: '' }]);
    setBsAnswerMap({});
    setShowModal(true);
  }

  function openEdit(q: BankQuestion) {
    setBulkEditIds([]);
    setEditQ(q);
    const kelasList = String(q.kelas || '').split(',').map(k => k.trim()).filter(Boolean);
    const singleKelas = kelasList.length > 0 ? [kelasList[0]] : [];
    if (q.type === 'JODOH') {
      try {
        const pairs = Array.isArray(q.options)
          ? q.options as Array<{ q: string; a: string }>
          : JSON.parse(String(q.options || '[]'));
        setJodohPairs(pairs.length > 0 ? pairs : [{ q: '', a: '' }, { q: '', a: '' }]);
      } catch { setJodohPairs([{ q: '', a: '' }, { q: '', a: '' }]); }
      setBsAnswerMap({});
      setForm({ subject: q.subject, kelasList: singleKelas, type: q.type, content: q.content, image: q.image_url || '', options: '', correct: q.correct_answer, isRequired: q.is_required, point: q.point, tags: (q.tags || []).join(', ') });
    } else {
      const opts = Array.isArray(q.options) ? (q.options as string[]).join('\n') : String(q.options || '');
      if (q.type === 'BS') setBsAnswerMap(parseBSCorrectAnswer(String(q.correct_answer || '')));
      else setBsAnswerMap({});
      setForm({ subject: q.subject, kelasList: singleKelas, type: q.type, content: q.content, image: q.image_url || '', options: opts, correct: q.correct_answer, isRequired: q.is_required, point: q.point, tags: (q.tags || []).join(', ') });
    }
    setShowModal(true);
  }

  function openBulkEdit() {
    const ids = Array.from(selectedIds);
    if (ids.length < 2) {
      alert('Pilih minimal 2 soal untuk edit massal.');
      return;
    }
    if (!confirm(`Edit massal ${ids.length} soal terpilih?\nSemua field (isi, opsi, kunci, gambar, bobot, tags) akan disamakan.`)) {
      return;
    }
    const first = questions.find(q => selectedIds.has(q.bank_id));
    if (!first) {
      alert('Soal terpilih tidak ditemukan.');
      return;
    }
    openEdit(first);
    setBulkEditIds(ids);
  }

  function toggleKelas(k: string) {
    if (bulkEditIds.length > 0) return;
    if (editQ) {
      setForm(f => ({ ...f, kelasList: [k] }));
      return;
    }
    setForm(f => ({ ...f, kelasList: f.kelasList.includes(k) ? f.kelasList.filter(x => x !== k) : [...f.kelasList, k] }));
  }

  async function saveToQuestionBankWithRetry(payload: Record<string, unknown>, method: 'POST' | 'PUT') {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await fetch('/api/question-bank', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) return data;

      const msg = String(data.message || '').toLowerCase();
      const shouldRetry = msg.includes('sesi tidak valid') || msg.includes('akses ditolak');
      if (attempt < 2 && shouldRetry) {
        await new Promise(r => setTimeout(r, 260));
        continue;
      }
      return data;
    }
    return { success: false, message: 'Gagal menyimpan. Coba ulangi lagi.' };
  }

  async function save() {
    if (!session) return;
    if (!form.content.trim()) { alert('Isi soal wajib diisi.'); return; }
    const isBulkMode = bulkEditIds.length > 0;
    const isSingleEditMode = Boolean(editQ) && !isBulkMode;
    if (!isBulkMode && form.kelasList.length === 0) { alert('Pilih minimal satu kelas.'); return; }
    if (isSingleEditMode && form.kelasList.length !== 1) {
      alert('Edit per soal hanya untuk 1 kelas. Untuk update beberapa kelas sekaligus, gunakan Edit Massal.');
      return;
    }
    setSaving(true);

    let parsedOptions: unknown = [];
    let correctValue = form.correct;
    if (form.type === 'PG' || form.type === 'PG_KOMPLEKS' || form.type === 'BS') {
      parsedOptions = form.options.split('\n').map(o => o.trim()).filter(Boolean);
      if (form.type === 'BS') {
        const statements = parsedOptions as string[];
        if (statements.length < 2) {
          alert('Soal Benar/Salah minimal berisi 2 pernyataan.');
          setSaving(false);
          return;
        }

        const missing = statements
          .map((_, idx) => idx)
          .filter(idx => !bsAnswerMap[idx]);
        if (missing.length > 0) {
          const nomor = missing.map(i => i + 1).join(', ');
          alert(`Pilih kunci Benar/Salah untuk pernyataan nomor: ${nomor}`);
          setSaving(false);
          return;
        }

        const keyObj: Record<string, 'Benar' | 'Salah'> = {};
        statements.forEach((_, idx) => {
          keyObj[String(idx)] = bsAnswerMap[idx];
        });
        correctValue = JSON.stringify(keyObj);
      }
    } else if (form.type === 'JODOH') {
      parsedOptions = jodohPairs.filter(p => p.q.trim() && p.a.trim());
      if ((parsedOptions as Array<{ q: string; a: string }>).length < 2) {
        alert('Minimal 2 pasangan harus diisi.');
        setSaving(false);
        return;
      }
    }

    const tagsArr = form.tags.split(',').map(t => t.trim()).filter(Boolean);

    if (isBulkMode) {
      const payload = {
        userID: session.userID,
        token: session.token,
        bankIds: bulkEditIds,
        preserveKelas: true,
        subject: form.subject,
        kelas: form.kelasList.join(','),
        type: form.type,
        content: form.content,
        image: form.image,
        options: parsedOptions,
        correct: correctValue,
        isRequired: form.isRequired,
        point: form.point,
        tags: tagsArr,
      };
      const data = await saveToQuestionBankWithRetry(payload, 'PUT');
      if (!data.success) { alert(data.message); setSaving(false); return; }
      alert(`✅ Berhasil update massal ${bulkEditIds.length} soal.`);
    } else if (editQ) {
      const payload = { userID: session.userID, token: session.token, bankId: editQ.bank_id, subject: form.subject, kelas: form.kelasList[0] || String(editQ.kelas || ''), type: form.type, content: form.content, image: form.image, options: parsedOptions, correct: correctValue, isRequired: form.isRequired, point: form.point, tags: tagsArr };
      const data = await saveToQuestionBankWithRetry(payload, 'PUT');
      if (!data.success) { alert(data.message); setSaving(false); return; }
    } else {
      for (const kelas of form.kelasList) {
        const payload = { userID: session.userID, token: session.token, subject: form.subject, kelas, type: form.type, content: form.content, image: form.image, options: parsedOptions, correct: correctValue, isRequired: form.isRequired, point: form.point, tags: tagsArr };
        const data = await saveToQuestionBankWithRetry(payload, 'POST');
        if (!data.success) { alert(`Gagal simpan kelas ${kelas}: ${data.message}`); setSaving(false); return; }
        await new Promise(r => setTimeout(r, 15));
      }
    }
    setShowModal(false);
    setBulkEditIds([]);
    setSelectedIds(new Set());
    loadQuestions(session, filterSubject, filterKelas, filterType);
    setSaving(false);
  }

  async function deleteQ(bankId: string) {
    if (!session || !confirm('Hapus soal ini?')) return;
    await fetch('/api/question-bank', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userID: session.userID, token: session.token, bankId }) });
    loadQuestions(session, filterSubject, filterKelas, filterType);
  }

  async function importToExam() {
    if (!session || !selectedExam || selectedIds.size === 0) return;
    setImporting(true);
    const res = await fetch('/api/question-bank/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userID: session.userID, token: session.token, examId: selectedExam, bankIds: Array.from(selectedIds) }) });
    const data = await res.json();
    if (data.success) { alert(`✅ ${data.imported} soal berhasil diimport!`); setShowImport(false); setSelectedIds(new Set()); setSelectedExam(''); }
    else alert('Gagal: ' + data.message);
    setImporting(false);
  }

  async function handleImportExcel(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    if (excelSheetTypes.length === 0) { alert('Pilih minimal satu tipe soal.'); return; }
    const s = session;
    setImportingExcel(true);
    setImportResult(null);
    const file = e.target.files[0];
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const data = evt.target?.result;
        if (!data) return;
        const XLSX = await import('xlsx');
        const wb = XLSX.read(data, { type: 'array' });
        const sheetMap: Record<string, string[]> = {
          PG: ['📝 PG', 'PG'], PG_KOMPLEKS: ['📝 PG_KOMPLEKS', 'PG_KOMPLEKS', 'PG KOMPLEKS'],
          BS: ['✅ BS', 'BS'], JODOH: ['🔗 JODOH', 'JODOH'],
          Esai: ['✍️ ESAI', 'ESAI', 'Esai'],
        };

        let totalImported = 0, totalSkipped = 0;
        const allErrors: string[] = [];

        for (const sheetType of excelSheetTypes) {
          const targetNames = sheetMap[sheetType] || [sheetType];
          const sheetName = wb.SheetNames.find(n => {
            const nClean = n.toLowerCase().replace(/[^a-z]/g, '');
            return targetNames.some(t => {
              const tClean = t.toLowerCase().replace(/[^a-z]/g, '');
              return nClean === tClean || nClean.includes(tClean) || tClean.includes(nClean);
            });
          });

          if (!sheetName) { allErrors.push(`Sheet ${sheetType} tidak ditemukan`); continue; }

          const ws = wb.Sheets[sheetName];
          const rawRows = XLSX.utils.sheet_to_json(ws, { defval: '', range: 3 }) as Record<string, unknown>[];

          const normalizeKey = (k: string) => k.toLowerCase().trim().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
          const normalizedRaw = rawRows.map(r => {
            const obj: Record<string, unknown> = {};
            for (const k of Object.keys(r)) obj[normalizeKey(k)] = r[k];
            return obj;
          });

          const rows = normalizedRaw
            .filter(r => String(r['content'] || '').trim().length > 0 && String(r['content'] || '').trim() !== 'CONTENT')
            .map(r => ({
              subject: r['subject'] || r['mata_pelajaran'] || '',
              kelas: r['kelas'] || '',
              content: r['content'] || '',
              opsi_a: r['opsi_a'] || '', opsi_b: r['opsi_b'] || '',
              opsi_c: r['opsi_c'] || '', opsi_d: r['opsi_d'] || '', opsi_e: r['opsi_e'] || '',
              kunci: r['kunci'] || '',
              pernyataan_1: r['pernyataan_1'] || '', pernyataan_2: r['pernyataan_2'] || '',
              pernyataan_3: r['pernyataan_3'] || '', pernyataan_4: r['pernyataan_4'] || '',
              pernyataan_5: r['pernyataan_5'] || '',
              pasangan: r['pasangan_json_array'] || r['pasangan'] || '',
              point: r['point'] || r['poin'] || 10,
            }));

          if (rows.length === 0) { allErrors.push(`${sheetType}: tidak ada data soal`); continue; }

          const res = await fetch('/api/question-bank/import-excel', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userID: s.userID, token: s.token, rows, sheetType }),
          });
          const result = await res.json();
          if (result.success) {
            totalImported += result.imported || 0;
            totalSkipped += result.skipped || 0;
            allErrors.push(...(result.errors || []));
          } else {
            allErrors.push(`${sheetType}: ${result.message}`);
          }
        }

        setImportResult({ imported: totalImported, skipped: totalSkipped, errors: allErrors });
        if (totalImported > 0) loadQuestions(s, filterSubject, filterKelas, filterType);
      } catch (err) { alert('Gagal membaca file Excel: ' + String(err)); }
      setImportingExcel(false);
    };
    reader.readAsArrayBuffer(file);
    if (excelFileRef.current) excelFileRef.current.value = '';
  }

  async function handleImportWord(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    if (!wordSubject) { alert('Pilih mata pelajaran terlebih dahulu.'); return; }
    if (!wordKelas) { alert('Pilih kelas terlebih dahulu.'); return; }
    setImportingWord(true);
    setWordResult(null);
    const file = e.target.files[0];
    const formData = new FormData();
    formData.append('userID', session.userID);
    formData.append('token', session.token);
    formData.append('subject', wordSubject);
    formData.append('kelas', wordKelas);
    formData.append('file', file);
    try {
      const res = await fetch('/api/question-bank/import-word', { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success) {
        setWordResult({ imported: data.imported, skipped: data.skipped, errors: data.errors || [] });
        if (data.imported > 0) loadQuestions(session, filterSubject, filterKelas, filterType);
      } else {
        alert('Import gagal: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan saat mengupload file.'); }
    setImportingWord(false);
    if (wordFileRef.current) wordFileRef.current.value = '';
  }

  // ── Upload gambar soal ke Supabase Storage ──
  async function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setUploadingImage(true);
    const file = e.target.files[0];
    const formData = new FormData();
    formData.append('userID', session.userID);
    formData.append('token', session.token);
    formData.append('file', file);
    try {
      const res = await fetch('/api/question-bank/upload-image', { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success) {
        setForm(f => ({ ...f, image: data.url }));
        if (data.info) {
          const { originalKB, compressedKB, savingPct, width, height } = data.info;
          setUploadImageInfo({ originalKB, compressedKB, savingPct, width, height });
        }
      } else {
        alert('Gagal upload gambar: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan saat upload gambar.'); }
    setUploadingImage(false);
    if (imageFileRef.current) imageFileRef.current.value = '';
  }

  function toggleSelect(bankId: string) {
    setSelectedIds(prev => { const next = new Set(prev); if (next.has(bankId)) next.delete(bankId); else next.add(bankId); return next; });
  }
  function selectAll() {
    if (selectedIds.size === filtered.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(filtered.map(q => q.bank_id)));
  }
  function stripHtml(str: string) {
    return String(str || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function buildQuestionSignature(q: BankQuestion) {
    const cleanContent = stripHtml(q.content).toLowerCase().replace(/\s+/g, ' ').trim();
    const opt = typeof q.options === 'string' ? q.options : JSON.stringify(q.options || []);
    const tags = Array.isArray(q.tags) ? q.tags.join('|') : String(q.tags || '');
    return [
      q.subject || '',
      q.type || '',
      cleanContent,
      opt,
      String(q.correct_answer || '').trim().toLowerCase(),
      String(q.point || 0),
      tags.toLowerCase(),
      q.image_url || '',
    ].join('||');
  }

  // ── Download Soal sebagai Word per Mata Pelajaran ──
  async function downloadSoalWord(mapel: string, soalList: BankQuestion[]) {
    if (!session) return;
    setDownloadingWord(mapel);
    try {
      // Ambil nama user dari session
      const userName = session.username || session.userID || 'Guru';
      const userNip = session.nip || '';
      const res = await fetch('/api/question-bank/download-word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          subject: mapel,
          kelas: filterKelas || soalList[0]?.kelas || '',
          questions: soalList,
          userName,
          userNip,
          kegiatan: 'PSAJ',
        }),
      });

      if (!res.ok) {
        let err: { message?: string } = { message: 'Gagal generate dokumen.' };
        try {
          err = await res.json();
        } catch {
          err = { message: 'Gagal generate dokumen.' };
        }
        alert('Download gagal: ' + err.message);
        return;
      }

      // Download file dari response
      const blob = await res.blob();
      const safeMapel = mapel.toLowerCase().replace(/\s+/g, '_');
      const safeKelas = (filterKelas || soalList[0]?.kelas || '').toLowerCase().replace(/\s+/g, '_');
      const filename = `soal_akm_psaj_${safeMapel}${safeKelas ? '_kelas_' + safeKelas : ''}.docx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Terjadi kesalahan: ' + String(err));
    } finally {
      setDownloadingWord(null);
    }
  }

  // FIX #3: Toggle collapse per mata pelajaran
  function toggleCollapseMapel(mapel: string) {
    setCollapsedMapel(prev => {
      const next = new Set(prev);
      if (next.has(mapel)) next.delete(mapel);
      else next.add(mapel);
      return next;
    });
  }

  const filtered = questions.filter(q =>
    search === '' || stripHtml(q.content).toLowerCase().includes(search.toLowerCase()) || q.type.toLowerCase().includes(search.toLowerCase())
  );
  const isBulkEdit = bulkEditIds.length > 0;
  const isSingleEdit = Boolean(editQ) && !isBulkEdit;
  const bsStatements = form.options.split('\n').map(o => o.trim()).filter(Boolean);

  // FIX #3: Kelompokkan soal berdasarkan mata pelajaran, urutkan A-Z
  const groupedByMapel = filtered.reduce((acc: Record<string, BankQuestion[]>, q) => {
    const mapel = q.subject || 'Lainnya';
    if (!acc[mapel]) acc[mapel] = [];
    acc[mapel].push(q);
    return acc;
  }, {});
  const sortedMapelKeys = Object.keys(groupedByMapel).sort();
  const dedupeAcrossClasses = !filterKelas;
  const effectiveCountByMapel: Record<string, number> = {};
  const duplicateRowsByMapel: Record<string, number> = {};
  const totalPoinByMapel: Record<string, number> = {};

  for (const mapel of sortedMapelKeys) {
    const list = groupedByMapel[mapel];
    if (!dedupeAcrossClasses) {
      effectiveCountByMapel[mapel] = list.length;
      duplicateRowsByMapel[mapel] = 0;
      totalPoinByMapel[mapel] = list.reduce((s, q) => s + (q.point || 0), 0);
      continue;
    }

    const seen = new Set<string>();
    let uniqueCount = 0;
    let uniquePoint = 0;
    for (const q of list) {
      const sig = buildQuestionSignature(q);
      if (seen.has(sig)) continue;
      seen.add(sig);
      uniqueCount += 1;
      uniquePoint += q.point || 0;
    }

    effectiveCountByMapel[mapel] = uniqueCount;
    duplicateRowsByMapel[mapel] = Math.max(0, list.length - uniqueCount);
    totalPoinByMapel[mapel] = uniquePoint;
  }
  const totalDuplicateRows = Object.values(duplicateRowsByMapel).reduce((s, v) => s + v, 0);

  // Warna badge per mata pelajaran (cycling)
  const MAPEL_COLORS = [
    { border: 'border-blue-300', bg: 'bg-blue-600', text: 'text-blue-700', light: 'bg-blue-50' },
    { border: 'border-purple-300', bg: 'bg-purple-600', text: 'text-purple-700', light: 'bg-purple-50' },
    { border: 'border-green-300', bg: 'bg-green-600', text: 'text-green-700', light: 'bg-green-50' },
    { border: 'border-amber-300', bg: 'bg-amber-500', text: 'text-amber-700', light: 'bg-amber-50' },
    { border: 'border-rose-300', bg: 'bg-rose-600', text: 'text-rose-700', light: 'bg-rose-50' },
    { border: 'border-indigo-300', bg: 'bg-indigo-600', text: 'text-indigo-700', light: 'bg-indigo-50' },
    { border: 'border-teal-300', bg: 'bg-teal-600', text: 'text-teal-700', light: 'bg-teal-50' },
    { border: 'border-orange-300', bg: 'bg-orange-500', text: 'text-orange-700', light: 'bg-orange-50' },
  ];

  return (
    <div className="space-y-6 fade-in">
      {/* ══════════════════════════════════════════
          HEADER
          FIX #1 & #2: Tambah template Word untuk eksak & non-eksak,
          susun dalam grid 2 kolom (Excel | Word) per kategori
          ══════════════════════════════════════════ */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading">Bank Soal</h1>
          <p className="text-slate-500 text-sm">Kelola dan gunakan kembali soal untuk berbagai ujian</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {selectedIds.size > 1 && (
            <button
              onClick={openBulkEdit}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 text-white font-semibold text-sm hover:bg-amber-600 transition-all">
              <i className="fas fa-layer-group" /> Edit Massal {selectedIds.size} Soal
            </button>
          )}
          {selectedIds.size > 0 && (
            <button onClick={() => {
              if (session) void reloadExams(session);
              setShowImport(true);
            }} className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-500 text-white font-semibold text-sm hover:bg-green-600 transition-all">
              <i className="fas fa-file-import" /> Import {selectedIds.size} Soal
            </button>
          )}

          {/* ── Template Download: grid 2x2 (Eksak & Non-Eksak × Excel & Word) ── */}
          <div className="flex flex-col gap-1">
            {/* Baris 1: Eksak — Excel & Word */}
            <div className="flex gap-1">
              <a href="/template_soal_eksak.xlsx" download
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-blue-200 text-blue-700 font-semibold text-xs hover:bg-blue-50 transition-all">
                <i className="fas fa-file-excel text-green-600" />
                <div className="leading-tight">
                  <div>Template Excel Eksak</div>
                  <div className="font-normal text-blue-400">Mat · Fis · Kim · Bio (25 soal)</div>
                </div>
              </a>
              <a href="/template_soal_eksak.docx" download
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-blue-200 text-blue-700 font-semibold text-xs hover:bg-blue-50 transition-all">
                <i className="fas fa-file-word text-blue-600" />
                <div className="leading-tight">
                  <div>Template Word Eksak</div>
                  <div className="font-normal text-blue-400">Mat · Fis · Kim · Bio (25 soal)</div>
                </div>
              </a>
            </div>
            {/* Baris 2: Non-Eksak — Excel & Word */}
            <div className="flex gap-1">
              <a href="/template_soal_non_eksak.xlsx" download
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-green-200 text-green-700 font-semibold text-xs hover:bg-green-50 transition-all">
                <i className="fas fa-file-excel text-green-600" />
                <div className="leading-tight">
                  <div>Template Excel Non-Eksak</div>
                  <div className="font-normal text-green-400">Semua mapel lainnya (30 soal)</div>
                </div>
              </a>
              <a href="/template_soal_non_eksak.docx" download
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-green-200 text-green-700 font-semibold text-xs hover:bg-green-50 transition-all">
                <i className="fas fa-file-word text-blue-600" />
                <div className="leading-tight">
                  <div>Template Word Non-Eksak</div>
                  <div className="font-normal text-green-400">Semua mapel lainnya (30 soal)</div>
                </div>
              </a>
            </div>
          </div>

          <button onClick={() => { setImportResult(null); setShowImportExcel(true); }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-purple-200 text-purple-700 font-semibold text-sm hover:bg-purple-50 transition-all">
            <i className="fas fa-file-excel text-green-600" /> Import Excel
          </button>
          <button onClick={() => { setWordResult(null); setShowImportWord(true); }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-blue-200 text-blue-700 font-semibold text-sm hover:bg-blue-50 transition-all">
            <i className="fas fa-file-word text-blue-600" /> Import Word
          </button>
          <button onClick={openNew} className="btn-primary flex items-center gap-2 px-5">
            <i className="fas fa-plus" /> Tulis Soal
          </button>
        </div>
      </div>

      {/* Info */}
      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-start gap-3">
        <i className="fas fa-lightbulb text-blue-500 mt-0.5" />
        <div className="text-sm text-blue-700">
          <strong>Bank Soal</strong> — Tambah soal manual, import dari Excel atau Word, atau centang soal lalu <strong>Import ke Ujian</strong>.
          Download <strong>Template Excel/Word</strong> (Eksak 25 soal · Non-Eksak 30 soal) untuk panduan format import massal.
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
            <button onClick={applyFilter} className="w-full btn-primary py-2.5 text-sm flex items-center justify-center gap-2">
              <i className="fas fa-filter" /> Filter
            </button>
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════
          DAFTAR SOAL
          FIX #3: Dikelompokkan per Mata Pelajaran
          ══════════════════════════════════════════ */}
      <div className="dash-card">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-database text-purple-500" /> Daftar Soal
              <span className="bg-purple-100 text-purple-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
            </h2>
            {filtered.length > 0 && (
              <button onClick={selectAll} className="text-xs px-3 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                {selectedIds.size === filtered.length ? 'Batal Semua' : 'Pilih Semua'}
              </button>
            )}
            {/* Tombol Expand/Collapse semua mapel */}
            {sortedMapelKeys.length > 1 && (
              <button
                onClick={() => {
                  if (collapsedMapel.size === sortedMapelKeys.length) {
                    setCollapsedMapel(new Set());
                  } else {
                    setCollapsedMapel(new Set(sortedMapelKeys));
                  }
                }}
                className="text-xs px-3 py-1 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center gap-1"
              >
                <i className={`fas ${collapsedMapel.size === sortedMapelKeys.length ? 'fa-expand-alt' : 'fa-compress-alt'} text-xs`} />
                {collapsedMapel.size === sortedMapelKeys.length ? 'Buka Semua' : 'Tutup Semua'}
              </button>
            )}
          </div>
          <input type="text" placeholder="Cari soal..." value={search} onChange={e => setSearch(e.target.value)}
            className="input-modern w-52 text-sm" style={{ userSelect: 'text' } as React.CSSProperties} />
        </div>

        {/* ── Summary Total Poin ── */}
        {!loading && filtered.length > 0 && (
          <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-3 flex-wrap">
            {sortedMapelKeys.map(mapel => {
              const total = totalPoinByMapel[mapel] || 0;
              const ok    = total === 100;
              const over  = total > 100;
              return (
                <div key={mapel}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border-2 transition-all
                    ${ok   ? 'bg-green-50 border-green-300 text-green-700'
                    : over  ? 'bg-red-50 border-red-300 text-red-700'
                    :         'bg-amber-50 border-amber-300 text-amber-700'}`}>
                  <i className={`fas ${ok ? 'fa-check-circle' : over ? 'fa-exclamation-circle' : 'fa-clock'}`} />
                  <span>{mapel}</span>
                  <span className="font-bold">{total} / 100 poin</span>
                  {ok   && <span className="text-green-500">✓ Lengkap</span>}
                  {over && <span className="text-red-500">! Melebihi</span>}
                  {!ok && !over && <span className="opacity-70">Kurang {100 - total} poin</span>}
                </div>
              );
            })}
            {dedupeAcrossClasses && totalDuplicateRows > 0 && (
              <div className="text-xs text-slate-500">
                Mode semua kelas aktif: poin dihitung per soal unik, tidak mengulang soal yang sama antar kelas.
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="p-12 text-center text-slate-400">
            <i className="fas fa-circle-notch fa-spin text-3xl mb-3 block" />Memuat bank soal...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <i className="fas fa-database text-5xl mb-3 block opacity-30" />
            <p className="font-medium">Belum ada soal</p>
            <p className="text-sm mt-1">Tambah soal manual, import Excel, atau ubah filter</p>
          </div>
        ) : (
          // ── Render per Mata Pelajaran ──
          <div className="divide-y divide-slate-100">
            {sortedMapelKeys.map((mapel, mapelIdx) => {
              const soalList = groupedByMapel[mapel];
              const color = MAPEL_COLORS[mapelIdx % MAPEL_COLORS.length];
              const isCollapsed = collapsedMapel.has(mapel);
              const allMapelSelected = soalList.every(q => selectedIds.has(q.bank_id));
              const someMapelSelected = soalList.some(q => selectedIds.has(q.bank_id));

              return (
                <div key={mapel}>
                  {/* Header Mata Pelajaran */}
                  <div
                    className={`flex items-center justify-between px-4 py-3 cursor-pointer select-none transition-colors ${color.light} border-b border-slate-100 hover:brightness-95`}
                    onClick={() => toggleCollapseMapel(mapel)}
                  >
                    <div className="flex items-center gap-3">
                      {/* Checkbox pilih semua soal dalam mapel ini */}
                      <input
                        type="checkbox"
                        checked={allMapelSelected}
                        ref={el => {
                          if (el) el.indeterminate = someMapelSelected && !allMapelSelected;
                        }}
                        onChange={(e) => {
                          e.stopPropagation();
                          setSelectedIds(prev => {
                            const next = new Set(prev);
                            if (allMapelSelected) {
                              soalList.forEach(q => next.delete(q.bank_id));
                            } else {
                              soalList.forEach(q => next.add(q.bank_id));
                            }
                            return next;
                          });
                        }}
                        onClick={e => e.stopPropagation()}
                        className="w-4 h-4 cursor-pointer flex-shrink-0"
                      />
                      <div className={`w-1 h-5 rounded-full ${color.bg} flex-shrink-0`} />
                      <span className={`font-bold text-sm ${color.text}`}>{mapel}</span>
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${color.bg} text-white`}>
                        {soalList.length} soal
                      </span>
                      {dedupeAcrossClasses && duplicateRowsByMapel[mapel] > 0 && (
                        <span className="text-[11px] text-slate-500">
                          ({effectiveCountByMapel[mapel]} unik)
                        </span>
                      )}
                      {someMapelSelected && (
                        <span className="text-xs text-slate-500">
                          ({soalList.filter(q => selectedIds.has(q.bank_id)).length} dipilih)
                        </span>
                      )}
                      {/* Indikator total poin per mapel */}
                      {(() => {
                        const total = totalPoinByMapel[mapel] || 0;
                        const ok    = total === 100;
                        const over  = total > 100;
                        return (
                          <span className={`ml-1 text-xs font-bold px-2 py-0.5 rounded-full
                            ${ok   ? 'bg-green-500 text-white'
                            : over  ? 'bg-red-500 text-white'
                            :         'bg-amber-400 text-white'}`}>
                            {total}/100 poin
                          </span>
                        );
                      })()}
                    </div>
                    {/* Tombol Download Word + chevron */}
                    <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          await downloadSoalWord(mapel, soalList);
                        }}
                        disabled={downloadingWord === mapel}
                        title={`Download soal ${mapel} sebagai Word`}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all
                          ${downloadingWord === mapel
                            ? 'border-blue-300 bg-blue-50 text-blue-400 cursor-wait'
                            : `border-${color.border.replace('border-','')} bg-white ${color.text} hover:${color.light}`
                          }`}
                      >
                        {downloadingWord === mapel
                          ? <><i className="fas fa-circle-notch fa-spin" /> Membuat...</>
                          : <><i className="fas fa-file-word text-blue-600" /> Download Soal</>
                        }
                      </button>
                      <i className={`fas fa-chevron-${isCollapsed ? 'down' : 'up'} text-xs ${color.text} transition-transform`} />
                    </div>
                  </div>

                  {/* List Soal dalam Mapel — collapsible */}
                  {!isCollapsed && (
                    <div className="divide-y divide-slate-50">
                      {soalList.map((q, idx) => (
                        <div key={q.bank_id} className={`p-4 hover:bg-slate-50 transition-all ${selectedIds.has(q.bank_id) ? 'bg-blue-50' : ''}`}>
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(q.bank_id)}
                              onChange={() => toggleSelect(q.bank_id)}
                              className="mt-1 w-4 h-4 accent-blue-500 cursor-pointer flex-shrink-0"
                            />
                            {/* Nomor urut dalam mapel */}
                            <span className="text-xs font-bold text-slate-400 mt-0.5 flex-shrink-0 w-6">{idx + 1}</span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-2 flex-wrap">
                                <span className={`badge text-xs ${TYPE_COLORS[q.type] || 'bg-slate-100 text-slate-600'}`}>
                                  {TYPE_LABELS[q.type] || q.type}
                                </span>
                                <span className="text-xs text-slate-400">Kelas {q.kelas}</span>
                                <span className="text-xs text-amber-600 font-semibold">{q.point} poin</span>
                                {q.created_by === 'system' && (
                                  <span className="text-xs px-2 py-0.5 bg-green-50 text-green-600 rounded-full font-semibold">
                                    <i className="fas fa-star text-yellow-400 mr-1" />Referensi
                                  </span>
                                )}
                              </div>
                              <p className="text-sm text-slate-700 leading-relaxed line-clamp-2">{stripHtml(q.content)}</p>
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <button onClick={() => setPreviewQ(q)} className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-500" title="Preview">
                                <i className="fas fa-eye text-xs" />
                              </button>
                              <button onClick={() => openEdit(q)} className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500" title="Edit">
                                <i className="fas fa-edit text-xs" />
                              </button>
                              {q.created_by !== 'system' && (
                                <button onClick={() => deleteQ(q.bank_id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-500" title="Hapus">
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
              );
            })}
          </div>
        )}
      </div>

      {/* ── Modal Tambah/Edit Soal ── */}
      {showModal && (
        <ModalBox onClose={() => { setShowModal(false); setBulkEditIds([]); }}>
          <div className="p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-2">
              {isBulkEdit ? `Edit Massal ${bulkEditIds.length} Soal` : editQ ? 'Edit Soal Bank' : 'Tambah Soal ke Bank'}
            </h3>
            {isBulkEdit && (
              <p className="text-xs text-blue-600 mb-3">
                Perubahan akan diterapkan ke semua soal terpilih lintas kelas. Kelas asli setiap soal tetap dipertahankan.
              </p>
            )}
            <div className="space-y-4">
              {/* Mapel & Tipe */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                  <select value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} className="input-modern">
                    {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Tipe Soal</label>
                  <select
                    value={form.type}
                    onChange={e => {
                      const nextType = e.target.value;
                      setForm(f => ({ ...f, type: nextType, correct: nextType === 'BS' ? '' : f.correct }));
                      setBsAnswerMap({});
                    }}
                    className="input-modern">
                    {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </div>

              {/* Multi Kelas */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-semibold text-slate-600">
                    Kelas <span className="text-blue-500 font-normal">{isSingleEdit ? '(edit per soal: 1 kelas)' : '(bisa pilih lebih dari satu)'}</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={isBulkEdit || isSingleEdit}
                      onClick={() => setForm(f => ({ ...f, kelasList: [...listKelas] }))}
                      className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold disabled:opacity-40 disabled:cursor-not-allowed">
                      Pilih Semua
                    </button>
                    <button
                      type="button"
                      disabled={isBulkEdit || isSingleEdit}
                      onClick={() => setForm(f => ({ ...f, kelasList: [] }))}
                      className="text-xs px-2 py-1 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200 font-semibold disabled:opacity-40 disabled:cursor-not-allowed">
                      Reset
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  {listKelas.map(k => {
                    const checked = form.kelasList.includes(k);
                    return (
                      <label key={k} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 transition-all text-sm font-semibold select-none ${isBulkEdit ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${checked ? 'bg-blue-500 border-blue-500 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'}`}>
                        <input type="checkbox" checked={checked} disabled={isBulkEdit} className="sr-only" onChange={() => toggleKelas(k)} />
                        {checked && <i className="fas fa-check text-xs" />}
                        {k}
                      </label>
                    );
                  })}
                </div>
                {isBulkEdit && (
                  <p className="text-xs text-amber-600 mt-1.5">
                    Edit massal sedang aktif: pilihan kelas dinonaktifkan untuk menjaga kelas tiap soal tetap sama.
                  </p>
                )}
                {isSingleEdit && (
                  <p className="text-xs text-amber-600 mt-1.5">
                    Edit per-soal hanya 1 kelas. Untuk update soal yang sama di banyak kelas, gunakan Edit Massal.
                  </p>
                )}
                {form.kelasList.length > 0 && (
                  <p className="text-xs text-blue-600 mt-1.5">
                    <i className="fas fa-info-circle mr-1" />
                    Dipilih: <strong>{form.kelasList.join(', ')}</strong>
                    {form.kelasList.length > 1 && !editQ && <span className="text-slate-400 ml-1">→ disimpan terpisah per kelas</span>}
                  </p>
                )}
              </div>

              {/* Isi Soal */}
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Isi Soal</label>
                <textarea value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
                  rows={4} className="w-full input-modern resize-y" placeholder="Tulis isi soal..."
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>

              {/* Gambar Soal (opsional) */}
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  Gambar Soal <span className="text-slate-400 font-normal">(opsional — untuk soal bergambar)</span>
                </label>
                {form.image ? (
                  <div className="relative inline-block">
                    <img src={form.image} alt="Preview" className="max-h-40 rounded-xl border border-slate-200 object-contain" />
                    <button
                      type="button"
                      onClick={() => setForm(f => ({ ...f, image: '' }))}
                      className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 text-white rounded-full text-xs flex items-center justify-center hover:bg-red-600"
                      title="Hapus gambar"
                    >
                      <i className="fas fa-times" />
                    </button>
                  </div>
                ) : (
                  <label className={`flex items-center gap-3 px-4 py-3 rounded-xl border-2 border-dashed cursor-pointer transition-all w-fit
                    ${uploadingImage ? 'border-blue-300 bg-blue-50' : 'border-slate-300 hover:border-blue-400 hover:bg-blue-50'}`}>
                    {uploadingImage
                      ? <><i className="fas fa-circle-notch fa-spin text-blue-500" /><span className="text-sm text-blue-600 font-semibold">Mengupload...</span></>
                      : <><i className="fas fa-image text-slate-400 text-lg" /><span className="text-sm text-slate-600 font-semibold">Klik untuk upload gambar</span><span className="text-xs text-slate-400">JPG, PNG, GIF, WEBP - maks 5 MB</span></>
                    }
                    <input ref={imageFileRef} type="file" accept="image/*" className="hidden" onChange={handleUploadImage} disabled={uploadingImage} />
                  </label>
                )}
                <p className="text-xs text-slate-500 mt-1.5">
                  Gambar otomatis dioptimasi ke WebP supaya loading lebih ringan di mobile/laptop.
                </p>
                {uploadImageInfo && (
                  <p className="text-xs text-blue-600 mt-1">
                    Upload terakhir: {uploadImageInfo.originalKB}KB -&gt; {uploadImageInfo.compressedKB}KB (hemat {uploadImageInfo.savingPct}%), resolusi {uploadImageInfo.width}x{uploadImageInfo.height}.
                  </p>
                )}
              </div>

              {/* Opsi PG / PG_KOMPLEKS / BS */}
              {(form.type === 'PG' || form.type === 'PG_KOMPLEKS' || form.type === 'BS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    Opsi Jawaban <span className="text-slate-400 font-normal">(satu per baris)</span>
                  </label>
                  <textarea value={form.options} onChange={e => {
                    const nextOptions = e.target.value;
                    setForm(f => ({ ...f, options: nextOptions }));
                    if (form.type === 'BS') {
                      const count = nextOptions.split('\n').map(o => o.trim()).filter(Boolean).length;
                      setBsAnswerMap(prev => {
                        const next: Record<number, 'Benar' | 'Salah'> = {};
                        for (let i = 0; i < count; i++) {
                          if (prev[i]) next[i] = prev[i];
                        }
                        return next;
                      });
                    }
                  }}
                    rows={5} className="w-full input-modern resize-y"
                    placeholder={form.type === 'BS' ? 'Pernyataan 1\nPernyataan 2\nPernyataan 3' : 'Opsi A\nOpsi B\nOpsi C\nOpsi D\nOpsi E'}
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              {/* Kunci PG / PG_KOMPLEKS */}
              {(form.type === 'PG' || form.type === 'PG_KOMPLEKS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Kunci Jawaban</label>
                  <input type="text" value={form.correct} onChange={e => setForm(f => ({ ...f, correct: e.target.value }))}
                    className="input-modern"
                    placeholder="Teks opsi yang benar / huruf A-E"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              {/* Kunci BS - klik Benar/Salah, tanpa format JSON */}
              {form.type === 'BS' && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Kunci Benar/Salah</label>
                  <p className="text-xs text-slate-500 mb-2">Klik pilihan untuk setiap pernyataan. Tidak perlu menulis format array/JSON.</p>
                  {bsStatements.length === 0 ? (
                    <div className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                      Isi dulu pernyataan pada kolom Opsi Jawaban.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {bsStatements.map((stmt, idx) => (
                        <div key={idx} className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                          <div className="text-sm text-slate-700 mb-2">
                            <span className="font-semibold text-slate-500 mr-2">#{idx + 1}</span>
                            {stmt}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setBsAnswerMap(prev => ({ ...prev, [idx]: 'Benar' }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${
                                bsAnswerMap[idx] === 'Benar'
                                  ? 'bg-green-500 border-green-500 text-white'
                                  : 'bg-white border-slate-200 text-slate-600 hover:border-green-300'
                              }`}>
                              Benar
                            </button>
                            <button
                              type="button"
                              onClick={() => setBsAnswerMap(prev => ({ ...prev, [idx]: 'Salah' }))}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${
                                bsAnswerMap[idx] === 'Salah'
                                  ? 'bg-red-500 border-red-500 text-white'
                                  : 'bg-white border-slate-200 text-slate-600 hover:border-red-300'
                              }`}>
                              Salah
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* JODOH — UI Pasangan Dinamis */}
              {form.type === 'JODOH' && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-sm font-semibold text-slate-600">
                      Pasangan Soal <span className="text-slate-400 font-normal">(min. 2)</span>
                    </label>
                    <button type="button" onClick={() => setJodohPairs(p => [...p, { q: '', a: '' }])}
                      className="text-xs px-3 py-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold flex items-center gap-1">
                      <i className="fas fa-plus" /> Tambah Baris
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 mb-1 px-1">
                    <div className="text-xs font-bold text-blue-600"><i className="fas fa-question-circle mr-1" />Pertanyaan</div>
                    <div className="text-xs font-bold text-green-600"><i className="fas fa-check-circle mr-1" />Jawaban</div>
                  </div>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {jodohPairs.map((pair, idx) => (
                      <div key={idx} className="grid grid-cols-2 gap-2 items-center group">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-400 w-5 text-center flex-shrink-0">{idx + 1}</span>
                          <input type="text" value={pair.q}
                            onChange={e => setJodohPairs(p => p.map((x, i) => i === idx ? { ...x, q: e.target.value } : x))}
                            className="input-modern text-sm flex-1" placeholder={`Pertanyaan ${idx + 1}`}
                            style={{ userSelect: 'text' } as React.CSSProperties} />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <i className="fas fa-arrow-right text-slate-300 text-xs flex-shrink-0" />
                          <input type="text" value={pair.a}
                            onChange={e => setJodohPairs(p => p.map((x, i) => i === idx ? { ...x, a: e.target.value } : x))}
                            className="input-modern text-sm flex-1" placeholder={`Jawaban ${idx + 1}`}
                            style={{ userSelect: 'text' } as React.CSSProperties} />
                          {jodohPairs.length > 2 && (
                            <button type="button" onClick={() => setJodohPairs(p => p.filter((_, i) => i !== idx))}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-red-400 opacity-0 group-hover:opacity-100 transition-all flex-shrink-0">
                              <i className="fas fa-times text-xs" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  {jodohPairs.filter(p => p.q && p.a).length > 0 && (
                    <div className="mt-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <p className="text-xs font-semibold text-slate-500 mb-2">Preview:</p>
                      <div className="flex flex-wrap gap-2">
                        {jodohPairs.filter(p => p.q && p.a).map((p, i) => (
                          <div key={i} className="flex items-center gap-1 text-xs">
                            <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-lg">{p.q}</span>
                            <i className="fas fa-arrow-right text-slate-400" />
                            <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded-lg">{p.a}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Bobot & Tags */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Bobot Nilai</label>
                  <input type="number" value={form.point} onChange={e => setForm(f => ({ ...f, point: parseFloat(e.target.value) }))} className="input-modern" min={1} />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Tags <span className="text-slate-400 font-normal">(pisah koma)</span></label>
                  <input type="text" value={form.tags} onChange={e => setForm(f => ({ ...f, tags: e.target.value }))}
                    className="input-modern" placeholder="teks, ejaan, kosakata"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button onClick={() => { setShowModal(false); setBulkEditIds([]); }} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">Batal</button>
              <button onClick={save} disabled={saving} className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> {isBulkEdit ? 'Simpan Perubahan Massal' : 'Simpan ke Bank'}</>}
              </button>
            </div>
          </div>
        </ModalBox>
      )}

      {/* ── Modal Import ke Ujian ── */}
      {showImport && (
        <ModalBox onClose={() => setShowImport(false)} maxWidth="max-w-md">
          <div className="p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-2 flex items-center gap-2">
              <i className="fas fa-file-import text-green-500" /> Import Soal ke Ujian
            </h3>
            <p className="text-slate-500 text-sm mb-4"><strong>{selectedIds.size} soal</strong> dipilih. Pilih ujian tujuan:</p>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Pilih Ujian</label>
                <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)} className="input-modern">
                  <option value="">-- Pilih Ujian --</option>
                  {exams.map(e => <option key={e.exam_id} value={e.exam_id}>{e.subject} — {e.kelas}</option>)}
                </select>
                {exams.length === 0 && (
                  <div className="mt-2 flex items-center justify-between">
                    <p className="text-xs text-amber-600"><i className="fas fa-exclamation-triangle mr-1" />Belum ada ujian.</p>
                    <button onClick={() => { if (session) void reloadExams(session); }}
                      className="text-xs px-2 py-1 bg-blue-50 text-blue-600 rounded-lg font-semibold">
                      <i className="fas fa-sync mr-1" />Muat Ulang
                    </button>
                  </div>
                )}
              </div>
              <div className="bg-slate-50 rounded-xl p-3 max-h-36 overflow-y-auto">
                <p className="text-xs font-semibold text-slate-500 mb-2">Soal dipilih:</p>
                {Array.from(selectedIds).map(id => {
                  const q = questions.find(q => q.bank_id === id);
                  if (!q) return null;
                  return (
                    <div key={id} className="text-xs text-slate-600 py-1 border-b border-slate-100 last:border-0 flex items-center gap-2">
                      <span className={`badge ${TYPE_COLORS[q.type]}`}>{q.type}</span>
                      {stripHtml(q.content).slice(0, 50)}...
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowImport(false)} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">Batal</button>
              <button onClick={importToExam} disabled={!selectedExam || importing}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                {importing ? <><i className="fas fa-circle-notch fa-spin" /> Mengimport...</> : <><i className="fas fa-check" /> Import</>}
              </button>
            </div>
          </div>
        </ModalBox>
      )}

      {/* ── Modal Import Excel ── */}
      {showImportExcel && (
        <ModalBox onClose={() => setShowImportExcel(false)} maxWidth="max-w-md">
          <div className="p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-2 flex items-center gap-2">
              <i className="fas fa-file-excel text-green-600" /> Import Soal dari Excel
            </h3>
            <p className="text-slate-500 text-sm mb-4">Upload file Excel template yang sudah diisi.</p>

            {!importResult ? (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-2">Tipe Soal (Sheet)</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { v: 'PG', label: 'PG', color: 'bg-blue-500' },
                      { v: 'PG_KOMPLEKS', label: 'PG Kompleks', color: 'bg-purple-500' },
                      { v: 'BS', label: 'Benar/Salah', color: 'bg-green-500' },
                      { v: 'JODOH', label: 'Menjodohkan', color: 'bg-teal-600' },
                      { v: 'Esai', label: 'Esai', color: 'bg-amber-500' },
                    ].map(t => {
                      const checked = excelSheetTypes.includes(t.v);
                      return (
                        <button key={t.v} type="button"
                          onClick={() => setExcelSheetTypes(prev => checked ? prev.filter(x => x !== t.v) : [...prev, t.v])}
                          className={`py-2 px-3 rounded-xl text-xs font-bold transition-all border-2 flex items-center justify-center gap-1 ${checked ? `${t.color} text-white border-transparent` : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'}`}>
                          {checked && <i className="fas fa-check text-xs" />}
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2 mt-2">
                    <button type="button" onClick={() => setExcelSheetTypes(['PG','PG_KOMPLEKS','BS','JODOH','Esai'])}
                      className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 font-semibold">Pilih Semua</button>
                    <button type="button" onClick={() => setExcelSheetTypes([])}
                      className="text-xs px-2 py-1 rounded-lg bg-slate-100 text-slate-500 font-semibold">Reset</button>
                  </div>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2">
                  <i className="fas fa-info-circle text-amber-500 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-amber-700">
                    Belum punya template?{' '}
                    <a href="/template_soal_eksak.xlsx" download className="font-bold underline text-blue-600">Excel Eksak</a>
                    {' · '}
                    <a href="/template_soal_non_eksak.xlsx" download className="font-bold underline text-green-600">Excel Non-Eksak</a>
                  </div>
                </div>
                <label className={`flex flex-col items-center justify-center gap-3 p-8 border-2 border-dashed rounded-xl cursor-pointer transition-all ${importingExcel ? 'border-blue-300 bg-blue-50' : 'border-slate-300 hover:border-blue-400 hover:bg-blue-50'}`}>
                  {importingExcel ? (
                    <><i className="fas fa-circle-notch fa-spin text-3xl text-blue-500" /><span className="text-sm font-semibold text-blue-600">Memproses...</span></>
                  ) : (
                    <><i className="fas fa-cloud-upload-alt text-4xl text-slate-300" />
                      <div className="text-center">
                        <p className="text-sm font-semibold text-slate-600">Klik untuk upload file Excel</p>
                        <p className="text-xs text-slate-400 mt-1">Sheet: <strong>{excelSheetTypes.length > 0 ? excelSheetTypes.join(', ') : 'Belum dipilih'}</strong></p>
                      </div>
                    </>
                  )}
                  <input ref={excelFileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel} disabled={importingExcel} />
                </label>
                <button onClick={() => setShowImportExcel(false)} className="w-full py-2 text-slate-400 hover:text-slate-600 text-sm">Batal</button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className={`p-4 rounded-xl border-2 ${importResult.imported > 0 ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
                  <div className="flex items-center gap-3 mb-2">
                    <i className={`fas ${importResult.imported > 0 ? 'fa-check-circle text-green-600' : 'fa-exclamation-circle text-red-500'} text-3xl`} />
                    <div>
                      <p className={`font-bold ${importResult.imported > 0 ? 'text-green-700' : 'text-red-700'}`}>
                        {importResult.imported > 0 ? 'Import Berhasil!' : 'Import Gagal'}
                      </p>
                      <p className="text-xs text-slate-500">✅ {importResult.imported} soal · ⚠️ {importResult.skipped} dilewati</p>
                    </div>
                  </div>
                  {importResult.errors.length > 0 && (
                    <div className="bg-white rounded-lg p-2 max-h-24 overflow-y-auto">
                      {importResult.errors.slice(0, 5).map((e, i) => <p key={i} className="text-xs text-red-600">• {e}</p>)}
                    </div>
                  )}
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setImportResult(null)} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold text-sm">Import Lagi</button>
                  <button onClick={() => { setShowImportExcel(false); setImportResult(null); }} className="flex-1 btn-primary py-2.5 rounded-xl text-sm">Selesai</button>
                </div>
              </div>
            )}
          </div>
        </ModalBox>
      )}

      {/* ── Modal Import Word ── */}
      {showImportWord && (
        <ModalBox onClose={() => setShowImportWord(false)} maxWidth="max-w-md">
          <div className="p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-2 flex items-center gap-2">
              <i className="fas fa-file-word text-blue-600" /> Import Soal dari Word
            </h3>
            <p className="text-slate-500 text-sm mb-4">Upload file Word (.docx) template yang sudah diisi.</p>

            {!wordResult ? (
              <div className="space-y-4">
                {/* Download template Word */}
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 flex items-start gap-2">
                  <i className="fas fa-info-circle text-blue-500 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-blue-700">
                    Belum punya template?{' '}
                    <a href="/template_soal_eksak.docx" download className="font-bold underline text-blue-600">Word Eksak</a>
                    {' · '}
                    <a href="/template_soal_non_eksak.docx" download className="font-bold underline text-green-600">Word Non-Eksak</a>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                    <select value={wordSubject} onChange={e => setWordSubject(e.target.value)} className="input-modern text-sm">
                      <option value="">-- Pilih Mapel --</option>
                      {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Kelas</label>
                    <select value={wordKelas} onChange={e => setWordKelas(e.target.value)} className="input-modern text-sm">
                      <option value="">-- Pilih Kelas --</option>
                      {listKelas.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                </div>
                <label className={`flex flex-col items-center justify-center gap-3 p-8 border-2 border-dashed rounded-xl cursor-pointer transition-all ${importingWord ? 'border-blue-300 bg-blue-50' : 'border-slate-300 hover:border-blue-400 hover:bg-blue-50'}`}>
                  {importingWord ? (
                    <><i className="fas fa-circle-notch fa-spin text-3xl text-blue-500" /><span className="text-sm font-semibold text-blue-600">Memproses...</span></>
                  ) : (
                    <><i className="fas fa-cloud-upload-alt text-4xl text-slate-300" />
                      <div className="text-center">
                        <p className="text-sm font-semibold text-slate-600">Klik untuk upload file Word</p>
                        <p className="text-xs text-slate-400 mt-1">Format: .docx</p>
                      </div>
                    </>
                  )}
                  <input ref={wordFileRef} type="file" accept=".docx" className="hidden" onChange={handleImportWord} disabled={importingWord} />
                </label>
                <button onClick={() => setShowImportWord(false)} className="w-full py-2 text-slate-400 hover:text-slate-600 text-sm">Batal</button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className={`p-4 rounded-xl border-2 ${wordResult.imported > 0 ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
                  <div className="flex items-center gap-3 mb-2">
                    <i className={`fas ${wordResult.imported > 0 ? 'fa-check-circle text-green-600' : 'fa-exclamation-circle text-red-500'} text-3xl`} />
                    <div>
                      <p className={`font-bold ${wordResult.imported > 0 ? 'text-green-700' : 'text-red-700'}`}>
                        {wordResult.imported > 0 ? 'Import Berhasil!' : 'Import Gagal'}
                      </p>
                      <p className="text-xs text-slate-500">✅ {wordResult.imported} soal · ⚠️ {wordResult.skipped} dilewati</p>
                    </div>
                  </div>
                  {wordResult.errors.length > 0 && (
                    <div className="bg-white rounded-lg p-2 max-h-24 overflow-y-auto">
                      {wordResult.errors.slice(0, 5).map((e, i) => <p key={i} className="text-xs text-red-600">• {e}</p>)}
                    </div>
                  )}
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setWordResult(null)} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold text-sm">Import Lagi</button>
                  <button onClick={() => { setShowImportWord(false); setWordResult(null); }} className="flex-1 btn-primary py-2.5 rounded-xl text-sm">Selesai</button>
                </div>
              </div>
            )}
          </div>
        </ModalBox>
      )}

      {/* ── Modal Preview ── */}
      {previewQ && (
        <ModalBox onClose={() => setPreviewQ(null)} maxWidth="max-w-lg">
          <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-eye text-blue-500" /> Preview Soal
              </h3>
              <button onClick={() => setPreviewQ(null)} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
                <i className="fas fa-times" />
              </button>
            </div>
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`badge ${TYPE_COLORS[previewQ.type]}`}>{TYPE_LABELS[previewQ.type]}</span>
                <span className="text-xs text-slate-400">{previewQ.subject} · Kelas {previewQ.kelas}</span>
                <span className="text-xs text-amber-600 font-semibold">{previewQ.point} poin</span>
              </div>
              <div className="text-sm text-slate-700 leading-relaxed p-4 bg-slate-50 rounded-xl" dangerouslySetInnerHTML={{ __html: previewQ.content }} />
              {previewQ.image_url && (
                <div className="w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                  <img src={previewQ.image_url} alt="Gambar soal"
                    className="w-full h-auto object-contain max-h-64"
                    loading="lazy" />
                </div>
              )}
              {Array.isArray(previewQ.options) && (previewQ.options as unknown[]).length > 0 && (
                <div className="space-y-2">
                  {previewQ.type === 'JODOH' ? (
                    (previewQ.options as Array<{ q: string; a: string }>).map((pair, i) => (
                      <div key={i} className="flex items-center gap-3 text-sm">
                        <span className="flex-1 bg-blue-50 p-2 rounded-lg text-blue-800">{pair.q}</span>
                        <i className="fas fa-arrow-right text-slate-400" />
                        <span className="flex-1 bg-green-50 p-2 rounded-lg text-green-800">{pair.a}</span>
                      </div>
                    ))
                  ) : previewQ.type === 'BS' ? (
                    (() => {
                      let keyObj: Record<string, string> = {};
                      try { keyObj = JSON.parse(previewQ.correct_answer); } catch { /* empty */ }
                      return (previewQ.options as string[]).map((stmt, i) => (
                        <div key={i} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200 text-sm">
                          <span className="flex-1 text-slate-700">{stripHtml(String(stmt))}</span>
                          <span className={`ml-3 font-bold ${keyObj[i] === 'Benar' ? 'text-green-600' : 'text-red-500'}`}>{keyObj[i] || '—'}</span>
                        </div>
                      ));
                    })()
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
                <div className="p-3 bg-amber-50 rounded-xl text-sm text-amber-700 italic">Soal esai — dinilai manual oleh guru</div>
              )}
            </div>
          </div>
        </ModalBox>
      )}
    </div>
  );
}
