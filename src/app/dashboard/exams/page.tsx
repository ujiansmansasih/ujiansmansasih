'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SessionUser, Exam, Question, ShuffleConfig, JodohPair } from '@/types';
import { compressImageClientSide } from '@/lib/client-image-compressor';
import {
  extractJenjangKelas,
  formatClassTokenDisplay,
  matchesClassFilter,
  parseClassCsv,
} from '@/lib/class-utils';
import { useAutoLogoutPause } from '@/components/session-auto-logout';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';

type QuestionForm = Omit<Partial<Question>, 'point'> & { point: string };

type BankQuestionItem = {
  id?: string | number;
  bank_id?: string;
  subject: string;
  kelas: string;
  type: Question['type'];
  content: string;
  image?: string;
  image_url?: string;
  options: string[] | string;
  correct?: string;
  correct_answer?: string;
  is_required?: boolean;
  point?: number;
};

const EMPTY_EXAM = {
  subject: '',
  kelasList: [] as string[],
  date: '',
  endDate: '',
  duration: 60,
  shuffleConfig: {
    PG: true,
    PG_KOMPLEKS: true,
    BS: true,
    JODOH: true,
    Esai: true,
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
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted) return null;
  return createPortal(
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 99999,
        overflowY: 'auto',
        overflowX: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
      className="no-print"
    >
      {/* Backdrop */}
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background: 'rgba(0,0,0,0.6)',
          backdropFilter: 'blur(2px)',
        }}
        onClick={onClose}
      />

      {/* Container Wrapper */}
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          justifyContent: 'center',
          alignItems: fullScreen ? 'stretch' : 'flex-start',
          minHeight: '100%',
          padding: fullScreen ? '0' : '20px 16px 40px 16px',
          pointerEvents: 'none',
        }}
      >
        {/* Modal Card */}
        <div
          style={{
            position: 'relative',
            background: 'white',
            pointerEvents: 'auto',
            width: fullScreen ? '100%' : '90%',
            maxWidth: fullScreen ? '100%' : maxWidth || '60%',
            minHeight: fullScreen ? '100vh' : 'auto',
            borderRadius: fullScreen ? '0' : '16px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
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
  } catch {
    return null;
  }
}

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr.map((v) => v.trim()).filter(Boolean)));
  if (Array.isArray(raw)) return uniq(raw.map((v) => String(v || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map((v) => String(v || '')));
    } catch {}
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
  const [examModalError, setExamModalError] = useState<string | null>(null);
  const [activeExamId, setActiveExamId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [showQModal, setShowQModal] = useState(false);
  const [editQ, setEditQ] = useState<Partial<Question> | null>(null);
  const [qForm, setQForm] = useState<QuestionForm>({
    type: 'PG',
    content: '',
    image_url: '',
    options: [],
    correct_answer: '',
    is_required: true,
    point: '',
  });
  const [uploadingQImage, setUploadingQImage] = useState(false);
  const qImageFileRef = useRef<HTMLInputElement>(null);
  const [qScopeMode, setQScopeMode] = useState<'ALL' | 'FORK'>('ALL');
  const [forkTargetClass, setForkTargetClass] = useState<string>('');
  const [syncTargetClasses, setSyncTargetClasses] = useState<string[]>([]);
  const [cloneExamQ, setCloneExamQ] = useState<Question | null>(null);
  const [cloneExamQTargets, setCloneExamQTargets] = useState<string[]>([]);
  const [cloningExamQ, setCloningExamQ] = useState(false);

  // Filter & Pencarian
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Aktif' | 'Non-Aktif' | 'Completed'>('ALL');
  const [classFilter, setClassFilter] = useState('ALL');

  // Modal Duplikasi / Kloning
  const [showCloneModal, setShowCloneModal] = useState(false);
  const [cloneExamSource, setCloneExamSource] = useState<Exam | null>(null);
  const [cloneForm, setCloneForm] = useState({
    subject: '',
    kelasList: [] as string[],
    date: '',
    endDate: '',
  });
  const [cloning, setCloning] = useState(false);

  // Modal Import dari Bank Soal
  const [showImportBankModal, setShowImportBankModal] = useState(false);
  const [bankQuestions, setBankQuestions] = useState<BankQuestionItem[]>([]);

  useAutoLogoutPause(showQModal || showExamModal || showImportBankModal);
  const [loadingBank, setLoadingBank] = useState(false);
  const [selectedBankIds, setSelectedBankIds] = useState<string[]>([]);
  const [importMode, setImportMode] = useState<'append' | 'replace'>('replace');
  const [importingBank, setImportingBank] = useState(false);
  const [bankTypeFilter, setBankTypeFilter] = useState('ALL');
  const [bankClassFilter, setBankClassFilter] = useState('ALL');
  const [importTargetExamIds, setImportTargetExamIds] = useState<string[]>([]);

  // Seleksi Massal & Hapus Mapel Ujian (Superadmin & Admin Ujian)
  const [selectedExamIds, setSelectedExamIds] = useState<Set<string>>(new Set());
  const [deletingExamId, setDeletingExamId] = useState<string | null>(null);
  const [deletingExamsBulk, setDeletingExamsBulk] = useState(false);
  const [showDeleteSubjectModal, setShowDeleteSubjectModal] = useState(false);
  const [selectedSubjectToDelete, setSelectedSubjectToDelete] = useState<string>('');

  const safeDuration =
    Number.isFinite(Number(examForm.duration)) && Number(examForm.duration) > 0
      ? Number(examForm.duration)
      : 60;

  const loadExams = useCallback(async (s: SessionUser) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
      const data = await res.json();
      setExams(Array.isArray(data) ? data : []);
    } catch {
      setExams([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    void loadExams(s);

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      void loadExams(s);
    }, 120_000);

    async function loadConfig() {
      try {
        const d = await fetchAppConfigClient();
        const nextKelas = normalizeStringList(d?.listKelas);
        const nextMapel = normalizeStringList(d?.listMapel);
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
    try {
      const res = await fetch(`/api/questions?examID=${examId}&userID=${s.userID}&token=${s.token}`);
      const data = await res.json();
      setQuestions(Array.isArray(data) ? data : []);
    } catch {
      setQuestions([]);
    }
  };

  useEffect(() => {
    if (editExam) return;
    if (examForm.subject && !listMapel.includes(examForm.subject)) {
      setExamForm((f) => ({ ...f, subject: '' }));
    }
  }, [editExam, examForm.subject, listMapel]);

  function toggleKelasExam(k: string) {
    setExamForm((f) => ({
      ...f,
      kelasList: f.kelasList.includes(k) ? f.kelasList.filter((x) => x !== k) : [...f.kelasList, k],
    }));
  }

  function toggleKelasClone(k: string) {
    setCloneForm((f) => ({
      ...f,
      kelasList: f.kelasList.includes(k) ? f.kelasList.filter((x) => x !== k) : [...f.kelasList, k],
    }));
  }

  function openNewExam() {
    setEditExam(null);
    setExamModalError(null);
    setExamForm({ ...EMPTY_EXAM, kelasList: [] });
    setShowExamModal(true);
  }

  const utcToWIBLocal = (d: string) => {
    if (!d) return '';
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return '';
    const wib = new Date(dt.getTime() + 7 * 3600 * 1000);
    return wib.toISOString().slice(0, 16);
  };

  function openEditExam(exam: Exam) {
    setEditExam(exam);
    setExamModalError(null);
    const kelasList = String(exam.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    setExamForm({
      subject: exam.subject,
      kelasList,
      date: utcToWIBLocal(exam.start_date),
      endDate: utcToWIBLocal(exam.end_date),
      duration: exam.duration,
      shuffleConfig: exam.shuffle_config || {
        PG: true,
        PG_KOMPLEKS: true,
        BS: true,
        JODOH: true,
        Esai: true,
      },
    });
    setShowExamModal(true);
  }

  async function saveExam() {
    const s = getSession();
    if (!s) return;
    setExamModalError(null);
    if (!examForm.subject) {
      setExamModalError('Mata pelajaran wajib dipilih.');
      return;
    }
    if (examForm.kelasList.length === 0) {
      setExamModalError('Pilih minimal satu kelas.');
      return;
    }
    if (!examForm.date || !examForm.endDate) {
      setExamModalError('Waktu mulai dan selesai wajib diisi.');
      return;
    }
    setSaving(true);
    try {
      const toWIB = (dt: string) => (dt ? dt + ':00+07:00' : dt);
      const payload = {
        userID: s.userID,
        token: s.token,
        subject: examForm.subject,
        kelas: examForm.kelasList.join(','),
        date: toWIB(examForm.date),
        endDate: toWIB(examForm.endDate),
        duration: examForm.duration,
        shuffleConfig: examForm.shuffleConfig,
        ...(editExam ? { examId: editExam.exam_id } : {}),
      };
      const res = await fetch('/api/exams', {
        method: editExam ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let data: { success?: boolean; message?: string } = {};
      try {
        data = await res.json();
      } catch {
        data = {};
      }
      if (res.ok && data.success) {
        setExamModalError(null);
        setShowExamModal(false);
        loadExams(s);
      } else {
        const errMsg = data.message || `Gagal menyimpan jadwal ujian (HTTP ${res.status}).`;
        setExamModalError(errMsg);
      }
    } catch (err) {
      setExamModalError(`Gagal terhubung ke server: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  }

  // =========================================================================
  // FUNGSI HAPUS JADWAL & MAPEL UJIAN (SUPERADMIN & ADMIN UJIAN)
  // =========================================================================
  async function deleteExam(exam: Exam) {
    const s = getSession();
    if (!s) return;

    const confirmMsg =
      `KONFIRMASI HAPUS MAPEL UJIAN:\n\n` +
      `Mata Pelajaran : ${exam.subject}\n` +
      `Kelas          : ${exam.kelas}\n` +
      `ID Ujian       : ${exam.exam_id}\n\n` +
      `PERHATIAN: Menghapus jadwal ujian ini akan menghapus permanen:\n` +
      `- Seluruh butir soal di dalam ujian ini\n` +
      `- Semua riwayat respon / lembar jawaban siswa\n` +
      `- Seluruh catatan log aktivitas terkait\n\n` +
      `Apakah Anda yakin ingin melanjutkan penghapusan?`;

    if (!confirm(confirmMsg)) return;

    setDeletingExamId(exam.exam_id);
    try {
      const res = await fetch('/api/exams', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userID: s.userID, token: s.token, examId: exam.exam_id }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        alert(data.message || 'Jadwal mapel ujian berhasil dihapus.');
        loadExams(s);
        if (activeExamId === exam.exam_id) setActiveExamId(null);
        setSelectedExamIds((prev) => {
          const next = new Set(prev);
          next.delete(exam.exam_id);
          return next;
        });
      } else {
        alert(`Gagal menghapus ujian: ${String(data?.message || 'Error tidak diketahui')}`);
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat menghapus jadwal ujian.');
    } finally {
      setDeletingExamId(null);
    }
  }

  async function handleDeleteSelectedExams() {
    const s = getSession();
    if (!s || selectedExamIds.size === 0) return;
    const count = selectedExamIds.size;

    const confirmMsg =
      `⚠️ PERINGATAN HAPUS MASSAL MAPEL UJIAN:\n\n` +
      `Anda akan menghapus ${count} jadwal ujian terpilih sekaligus.\n` +
      `Seluruh butir soal dan jawaban siswa yang terkait akan ikut terhapus permanen.\n\n` +
      `Apakah Anda yakin ingin menghapus ${count} ujian terpilih?`;

    if (!confirm(confirmMsg)) return;

    setDeletingExamsBulk(true);
    try {
      const res = await fetch('/api/exams', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          examIds: Array.from(selectedExamIds),
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        alert(data.message || `Berhasil menghapus ${count} jadwal ujian.`);
        loadExams(s);
        if (activeExamId && selectedExamIds.has(activeExamId)) {
          setActiveExamId(null);
        }
        setSelectedExamIds(new Set());
      } else {
        alert(`Gagal menghapus ujian terpilih: ${String(data?.message || 'Error tidak diketahui')}`);
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat menghapus ujian terpilih.');
    } finally {
      setDeletingExamsBulk(false);
    }
  }

  async function handleDeleteBySubject() {
    const s = getSession();
    if (!s || !selectedSubjectToDelete) {
      alert('Pilih mata pelajaran yang ingin dihapus terlebih dahulu.');
      return;
    }

    const matched = exams.filter((e) => e.subject === selectedSubjectToDelete);
    const count = matched.length;

    const confirmPrompt =
      `⚠️ PERINGATAN KRITIS: HAPUS SEMUA JADWAL MAPEL!\n\n` +
      `Mata Pelajaran: "${selectedSubjectToDelete}"\n` +
      `Ditemukan: ${count} jadwal ujian di berbagai kelas.\n\n` +
      `Seluruh jadwal, butir soal, dan nilai siswa untuk mapel "${selectedSubjectToDelete}" akan dihapus permanen.\n\n` +
      `Ketik nama mapel "${selectedSubjectToDelete}" untuk konfirmasi penghapusan:`;

    const userInput = prompt(confirmPrompt);
    if (!userInput || userInput.trim().toLowerCase() !== selectedSubjectToDelete.trim().toLowerCase()) {
      if (userInput !== null) {
        alert('Konfirmasi dibatalkan: Nama mata pelajaran tidak sesuai.');
      }
      return;
    }

    setDeletingExamsBulk(true);
    try {
      const res = await fetch('/api/exams', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          subject: selectedSubjectToDelete,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        alert(data.message || `Seluruh jadwal mapel "${selectedSubjectToDelete}" berhasil dihapus.`);
        setShowDeleteSubjectModal(false);
        setSelectedSubjectToDelete('');
        loadExams(s);
        if (activeExam && activeExam.subject === selectedSubjectToDelete) {
          setActiveExamId(null);
        }
        setSelectedExamIds(new Set());
      } else {
        alert(`Gagal menghapus mapel ujian: ${String(data?.message || 'Error tidak diketahui')}`);
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat menghapus mapel ujian.');
    } finally {
      setDeletingExamsBulk(false);
    }
  }

  // Buka Modal Kloning Ujian
  function openCloneModal(exam: Exam) {
    setCloneExamSource(exam);
    const kelasList = String(exam.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    setCloneForm({
      subject: exam.subject,
      kelasList,
      date: utcToWIBLocal(exam.start_date),
      endDate: utcToWIBLocal(exam.end_date),
    });
    setShowCloneModal(true);
  }

  async function handleExecuteClone() {
    const s = getSession();
    if (!s || !cloneExamSource) return;
    if (cloneForm.kelasList.length === 0) {
      alert('Pilih minimal satu kelas target untuk ujian hasil duplikasi.');
      return;
    }
    setCloning(true);
    const toWIB = (dt: string) => (dt ? dt + ':00+07:00' : dt);
    try {
      const res = await fetch('/api/exams/clone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          sourceExamId: cloneExamSource.exam_id,
          newSubject: cloneForm.subject,
          newKelas: cloneForm.kelasList.join(','),
          newStartDate: cloneForm.date ? toWIB(cloneForm.date) : undefined,
          newEndDate: cloneForm.endDate ? toWIB(cloneForm.endDate) : undefined,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || 'Ujian berhasil diduplikasi!');
        setShowCloneModal(false);
        loadExams(s);
      } else {
        alert(data.message || 'Gagal menduplikasi ujian.');
      }
    } catch {
      alert('Terjadi kesalahan saat menduplikasi ujian.');
    } finally {
      setCloning(false);
    }
  }

  // Buka Modal Import dari Bank Soal
  async function openImportBankModal() {
    const s = getSession();
    if (!s || !activeExam) return;
    setShowImportBankModal(true);
    setLoadingBank(true);
    setSelectedBankIds([]);
    setImportTargetExamIds([]);
    setBankTypeFilter('ALL');
    setImportMode('replace');
    const examClass = String(activeExam.kelas || '').split(',')[0]?.trim() || '';
    setBankClassFilter(examClass || 'ALL');
    try {
      const targetJenisUjian = activeExam.jenis_ujian || 'ACTIVE';
      const res = await fetch(
        `/api/question-bank?userID=${s.userID}&token=${s.token}&subject=${encodeURIComponent(
          activeExam.subject
        )}&jenis_ujian=${encodeURIComponent(targetJenisUjian)}`
      );
      const data = await res.json();
      const rawList: BankQuestionItem[] = Array.isArray(data) ? data : [];
      setBankQuestions(rawList);

      // Auto-select butir soal dari kelas yang cocok secara otomatis menggunakan bank_id / id unik
      const matchedByClass = examClass
        ? rawList.filter((q) => q.kelas === examClass)
        : rawList;
      const initialSelection = matchedByClass.length > 0 ? matchedByClass : rawList;
      setSelectedBankIds(initialSelection.map((q) => String(q.bank_id || q.id)));
    } catch {
      setBankQuestions([]);
    } finally {
      setLoadingBank(false);
    }
  }

  function toggleSelectBankId(id: string) {
    setSelectedBankIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleSelectAllBank() {
    const visibleIds = filteredBankQuestions.map((q) => String(q.bank_id || q.id));
    if (selectedBankIds.length >= visibleIds.length && visibleIds.length > 0) {
      setSelectedBankIds([]);
    } else {
      setSelectedBankIds(visibleIds);
    }
  }

  async function handleExecuteImportBank() {
    const s = getSession();
    if (!s || !activeExamId) return;
    if (selectedBankIds.length === 0) {
      alert('Pilih minimal satu butir soal dari Bank Soal untuk diimpor.');
      return;
    }
    const totalTargetExams = 1 + importTargetExamIds.length;
    const confirmMessage =
      totalTargetExams > 1
        ? `PERHATIAN: Sebanyak ${selectedBankIds.length} butir soal akan diimpor dan diterapkan langsung ke ${totalTargetExams} jadwal ujian kelas sekaligus.\n\nMode: ${
            importMode === 'replace' ? 'Ganti Semua (Timpa Soal Lama)' : 'Tambahkan ke Soal yang Ada'
          }.\n\nLanjutkan proses impor massal?`
        : importMode === 'replace'
        ? `PERHATIAN: Mode "Ganti Semua" akan menggantikan butir soal lama pada ujian ini dengan ${selectedBankIds.length} butir soal baru. Lanjutkan?`
        : `Impor ${selectedBankIds.length} butir soal ke ujian ini?`;

    if (!confirm(confirmMessage)) {
      return;
    }

    setImportingBank(true);
    try {
      const res = await fetch('/api/exams/import-bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          examId: activeExamId,
          examIds: importTargetExamIds,
          questionBankIds: selectedBankIds,
          mode: importMode,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || 'Soal berhasil diimpor ke jadwal ujian!');
        setShowImportBankModal(false);
        loadQuestions(activeExamId, s);
        loadExams(s);
      } else {
        alert(data.message || 'Gagal mengimpor soal.');
      }
    } catch {
      alert('Terjadi kesalahan saat mengimpor soal dari Bank Soal.');
    } finally {
      setImportingBank(false);
    }
  }

  function openQuestionsPanel(examId: string) {
    if (!session) return;
    setActiveExamId(examId);
    loadQuestions(examId, session);
  }

  function openNewQuestion() {
    setEditQ(null);
    setQForm({
      type: 'PG',
      content: '',
      image_url: '',
      options: [],
      correct_answer: '',
      is_required: true,
      point: '',
    });
    const examClasses = String(activeExam?.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    setQScopeMode('ALL');
    setForkTargetClass(examClasses[0] || '');
    setSyncTargetClasses([]);
    setShowQModal(true);
  }

  function openEditQuestion(q: Question) {
    setEditQ(q);
    setQForm({ ...q, point: String(q.point ?? ''), image_url: q.image_url || '' });
    const examClasses = String(activeExam?.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    setQScopeMode('ALL');
    setForkTargetClass(examClasses[0] || '');
    setSyncTargetClasses([]);
    setShowQModal(true);
  }

  async function handleUploadQImage(e: React.ChangeEvent<HTMLInputElement>) {
    const s = getSession();
    if (!s || !e.target.files?.length) return;
    setUploadingQImage(true);
    const rawFile = e.target.files[0];
    try {
      const file = await compressImageClientSide(rawFile, 'question');
      const formData = new FormData();
      formData.append('userID', s.userID);
      formData.append('token', s.token);
      formData.append('file', file);
      const res = await fetch('/api/question-bank/upload-image', { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success) {
        setQForm((f) => ({ ...f, image_url: data.url }));
      } else {
        alert('Gagal upload gambar: ' + (data.message || 'Error'));
      }
    } catch {
      alert('Terjadi kesalahan saat mengunggah gambar.');
    } finally {
      setUploadingQImage(false);
      if (qImageFileRef.current) qImageFileRef.current.value = '';
    }
  }

  function openCloneExamQModal(q: Question) {
    setCloneExamQ(q);
    const currentExamClasses = String(activeExam?.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const currentJenjang = extractJenjangKelas(currentExamClasses[0] || '');
    const siblingClasses = listKelas.filter((k) => {
      if (currentExamClasses.includes(k)) return false;
      if (currentJenjang) return extractJenjangKelas(k) === currentJenjang;
      return true;
    });
    setCloneExamQTargets(siblingClasses.length > 0 ? [siblingClasses[0]] : []);
  }

  async function handleExecuteCloneExamQ() {
    const s = getSession();
    if (!s || !activeExamId || !cloneExamQ) return;
    if (cloneExamQTargets.length === 0) {
      alert('Pilih minimal satu kelas tujuan untuk kloning.');
      return;
    }
    setCloningExamQ(true);
    try {
      const isEssay = cloneExamQ.type === 'Esai';
      const parsedPoint = isEssay ? 0 : parseFloat(String(cloneExamQ.point || '').replace(',', '.'));

      const res = await fetch('/api/questions/sync-classes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: s.userID,
          token: s.token,
          sourceExamId: activeExamId,
          questionId: cloneExamQ.question_id,
          targetClasses: cloneExamQTargets,
          oldContent: cloneExamQ.content,
          questionData: {
            type: cloneExamQ.type,
            content: cloneExamQ.content,
            image_url: cloneExamQ.image_url,
            options: cloneExamQ.options,
            correct_answer: cloneExamQ.correct_answer,
            is_required: cloneExamQ.is_required,
            point: isEssay ? 0 : (parsedPoint || 1),
          },
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || `Soal berhasil dikloning ke kelas ${cloneExamQTargets.join(', ')}!`);
        setCloneExamQ(null);
        setCloneExamQTargets([]);
        await loadExams(s);
      } else {
        alert(data.message || 'Gagal mengkloning butir soal.');
      }
    } catch (e) {
      alert('Terjadi kesalahan: ' + String(e));
    } finally {
      setCloningExamQ(false);
    }
  }

  async function saveQuestion() {
    const s = getSession();
    if (!s || !activeExamId) return;
    if (!String(qForm.content || '').trim() && !String(qForm.image_url || '').trim()) {
      alert('Isi soal atau gambar soal wajib diisi.');
      return;
    }
    const isEssay = qForm.type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseFloat(String(qForm.point || '').replace(',', '.'));
    if (!isEssay && (!Number.isFinite(parsedPoint) || parsedPoint <= 0)) {
      alert('Bobot nilai wajib diisi dan harus lebih dari 0.');
      return;
    }

    let normalizedOptions: Question['options'] = [];
    if (qForm.type === 'JODOH') {
      const pairs = Array.isArray(qForm.options)
        ? (qForm.options as JodohPair[]).filter((p) => p && (String(p.q || '').trim() || String(p.a || '').trim()))
        : [];
      const completePairs = pairs.filter((p) => String(p.q || '').trim() && String(p.a || '').trim());
      if (completePairs.length < 2) {
        alert('Soal Menjodohkan minimal berisi 2 pasangan yang terisi lengkap.');
        return;
      }
      normalizedOptions = completePairs;
    } else if (qForm.type !== 'Esai') {
      normalizedOptions = Array.isArray(qForm.options)
        ? (qForm.options as unknown[]).map((o) => String(o ?? '').trim()).filter(Boolean)
        : [];
    }

    const sanitizedQForm = {
      ...qForm,
      options: normalizedOptions,
      point: parsedPoint,
    };

    const examClasses = String(activeExam?.kelas || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    // Jika user memilih memisahkan jadwal ujian khusus untuk 1 kelas
    if (examClasses.length > 1 && qScopeMode === 'FORK' && forkTargetClass) {
      setSaving(true);
      try {
        const payload = {
          userID: s.userID,
          token: s.token,
          sourceExamId: activeExamId,
          forkClass: forkTargetClass,
          questionId: editQ ? (editQ as Question).question_id : undefined,
          questionData: sanitizedQForm,
        };
        const res = await fetch('/api/exams/fork-question', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.success) {
          alert(data.message || `Jadwal ujian berhasil dipisahkan khusus kelas ${forkTargetClass}!`);
          setShowQModal(false);
          await loadExams(s);
          if (data.newExamId) {
            setActiveExamId(data.newExamId);
            loadQuestions(data.newExamId, s);
          }
        } else {
          alert(data.message || 'Gagal memisahkan jadwal ujian.');
        }
      } catch (e) {
        alert('Terjadi kesalahan saat memisahkan ujian: ' + String(e));
      } finally {
        setSaving(false);
      }
      return;
    }

    setSaving(true);
    try {
      const payload = {
        userID: s.userID,
        token: s.token,
        examId: activeExamId,
        ...sanitizedQForm,
        questionId: editQ ? (editQ as Question).question_id : undefined,
      };
      const res = await fetch('/api/questions', {
        method: editQ ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let data: { success?: boolean; message?: string } | null = null;
      try {
        data = (await res.json()) as { success?: boolean; message?: string };
      } catch {
        data = null;
      }
      if (!res.ok || !data?.success) {
        alert(data?.message || `Gagal menyimpan soal (${res.status}).`);
        return;
      }

      if (syncTargetClasses.length > 0) {
        try {
          const syncRes = await fetch('/api/questions/sync-classes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userID: s.userID,
              token: s.token,
              sourceExamId: activeExamId,
              questionId: editQ ? (editQ as Question).question_id : undefined,
              targetClasses: syncTargetClasses,
              oldContent: editQ ? (editQ as Question).content : undefined,
              questionData: sanitizedQForm,
            }),
          });
          const syncData = await syncRes.json();
          if (syncData.message) {
            alert(syncData.message);
          }
        } catch (syncErr) {
          console.error('Sync classes error:', syncErr);
        }
      }
      setShowQModal(false);
      loadQuestions(activeExamId, s);
      await loadExams(s);
    } catch (e) {
      alert('Terjadi kesalahan saat menyimpan soal: ' + String(e));
    } finally {
      setSaving(false);
    }
  }

  async function deleteQuestion(questionId: string) {
    const s = getSession();
    if (!s || !activeExamId || !confirm('Hapus soal ini?')) return;
    await fetch('/api/questions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: s.userID, token: s.token, questionId }),
    });
    loadQuestions(activeExamId, s);
  }

  const statusBadge = (s: string) =>
    ({
      Aktif: 'bg-emerald-100 text-emerald-700 border border-emerald-200',
      'Non-Aktif': 'bg-slate-100 text-slate-600 border border-slate-200',
      Completed: 'bg-blue-100 text-blue-700 border border-blue-200',
    }[s] || 'bg-slate-100 text-slate-600');

  const formatPinExpiry = (iso?: string) =>
    iso ? new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '--:--';

  const activeExam = exams.find((e) => e.exam_id === activeExamId);

  // Filter List Ujian (Selalu Alfabet A-Z)
  const filteredExams = useMemo(() => {
    return exams
      .filter((exam) => {
        // 1. Status Filter
        if (statusFilter !== 'ALL' && exam.status !== statusFilter) {
          return false;
        }
        // 2. Class Filter
        if (classFilter !== 'ALL' && !matchesClassFilter(exam.kelas, classFilter)) {
          return false;
        }
        // 3. Search Query
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchSubject = String(exam.subject || '').toLowerCase().includes(q);
          const matchId = String(exam.exam_id || '').toLowerCase().includes(q);
          const matchKelas = String(exam.kelas || '').toLowerCase().includes(q);
          if (!matchSubject && !matchId && !matchKelas) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const subCmp = String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' });
        if (subCmp !== 0) return subCmp;
        return String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { numeric: true, sensitivity: 'base' });
      });
  }, [exams, statusFilter, classFilter, searchQuery]);

  // Daftar kelas yang tersedia di Bank Soal untuk mapel aktif
  const availableBankClasses = useMemo(() => {
    const map = new Map<string, number>();
    for (const bq of bankQuestions) {
      const k = formatClassTokenDisplay(bq.kelas);
      if (k) map.set(k, (map.get(k) || 0) + 1);
    }
    return Array.from(map.entries()).map(([kelas, count]) => ({ kelas, count }));
  }, [bankQuestions]);

  // Daftar ujian lain dengan mapel yang sama (untuk multi-distribusi soal ke kelas lain sekaligus)
  const siblingExams = useMemo(() => {
    if (!activeExam) return [];
    return exams.filter(
      (e) => e.subject === activeExam.subject && e.exam_id !== activeExam.exam_id
    );
  }, [exams, activeExam]);

  // Filter Bank Soal dalam modal import
  const filteredBankQuestions = useMemo(() => {
    return bankQuestions.filter((q) => {
      if (bankClassFilter !== 'ALL' && !matchesClassFilter(q.kelas, bankClassFilter)) return false;
      if (bankTypeFilter !== 'ALL' && q.type !== bankTypeFilter) return false;
      return true;
    });
  }, [bankQuestions, bankClassFilter, bankTypeFilter]);

  // Daftar Mata Pelajaran unik yang terdaftar pada jadwal ujian
  const uniqueExamSubjects = useMemo(() => {
    const map = new Map<string, { subject: string; count: number; classes: Set<string> }>();
    for (const e of exams) {
      const sub = e.subject;
      if (!sub) continue;
      const existing = map.get(sub) || { subject: sub, count: 0, classes: new Set<string>() };
      existing.count += 1;
      parseClassCsv(e.kelas)
        .map((k) => formatClassTokenDisplay(k))
        .filter(Boolean)
        .forEach((k) => existing.classes.add(k));
      map.set(sub, existing);
    }
    return Array.from(map.values()).sort((a, b) => a.subject.localeCompare(b.subject, 'id'));
  }, [exams]);

  const isAllExamsSelected =
    filteredExams.length > 0 &&
    filteredExams.every((e) => selectedExamIds.has(e.exam_id));

  const toggleSelectAllExams = () => {
    if (isAllExamsSelected) {
      setSelectedExamIds(new Set());
    } else {
      setSelectedExamIds(new Set(filteredExams.map((e) => e.exam_id)));
    }
  };

  const toggleSelectSingleExam = (examId: string) => {
    setSelectedExamIds((prev) => {
      const next = new Set(prev);
      if (next.has(examId)) next.delete(examId);
      else next.add(examId);
      return next;
    });
  };

  // Statistik Cepat
  const activeExamsCount = exams.filter((e) => e.status === 'Aktif').length;

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
      {/* Header & Compact Stats Pills */}
      <div className="flex-shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-file-alt text-blue-600 text-base sm:text-lg" /> Jadwal Ujian
          </h1>
          <div className="flex items-center gap-1.5 flex-wrap text-xs">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-semibold">
              <i className="fas fa-calendar-check text-[10px]" /> {exams.length} Jadwal
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
              <i className="fas fa-play-circle text-[10px]" /> {activeExamsCount} Aktif
            </span>
            {activeExamId && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 font-semibold">
                <i className="fas fa-clipboard-list text-[10px]" /> {questions.length} Soal
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center flex-wrap gap-1.5">
          {selectedExamIds.size > 0 && (
            <button
              onClick={handleDeleteSelectedExams}
              disabled={deletingExamsBulk}
              className="h-8 flex items-center gap-1.5 px-2.5 bg-red-600 hover:bg-red-700 text-white shadow-sm active:scale-95 transition-all text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
            >
              {deletingExamsBulk ? (
                <i className="fas fa-circle-notch fa-spin text-xs" />
              ) : (
                <i className="fas fa-trash-alt text-xs" />
              )}
              <span>Hapus ({selectedExamIds.size})</span>
            </button>
          )}

          <button
            onClick={() => {
              if (uniqueExamSubjects.length > 0) {
                setSelectedSubjectToDelete(uniqueExamSubjects[0].subject);
              }
              setShowDeleteSubjectModal(true);
            }}
            disabled={uniqueExamSubjects.length === 0}
            className="h-8 flex items-center gap-1.5 px-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 active:scale-95 transition-all text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
            title="Hapus seluruh jadwal ujian berdasarkan nama Mata Pelajaran"
          >
            <i className="fas fa-layer-group text-red-600 text-[11px]" />
            <span>Hapus Mapel</span>
          </button>

          <button
            onClick={openNewExam}
            className="btn-primary h-8 flex items-center gap-1.5 px-3 active:scale-95 transition-all text-xs font-semibold rounded-lg"
          >
            <i className="fas fa-plus text-[11px]" /> <span>Buat Ujian</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Daftar Ujian & Panel Soal (Full-width bila belum ada ujian dipilih) */}
      <div className="flex-1 min-h-0 grid lg:grid-cols-12 gap-2.5 sm:gap-3">
        {/* Kolom Kiri: Daftar Ujian */}
        <div className={`${activeExamId ? 'lg:col-span-7' : 'lg:col-span-12'} dash-card dash-card-table flex-1 min-h-0 flex flex-col`}>
          {/* Header Panel Daftar Ujian */}
          <div className="flex-shrink-0 p-2 sm:p-2.5 border-b border-slate-100 flex flex-col xl:flex-row xl:items-center justify-between gap-2 bg-white/95 z-10">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-bold text-slate-800 font-heading flex items-center gap-1.5 text-xs sm:text-sm">
                <i className="fas fa-file-signature text-blue-600" /> Daftar Jadwal Ujian
                <span className="bg-blue-100 text-blue-700 text-[11px] font-bold px-2 py-0.5 rounded-full">
                  {filteredExams.length}
                </span>
              </h2>
              {!activeExamId && filteredExams.length > 0 && (
                <span className="hidden md:inline text-[11px] text-slate-400">
                  Klik tombol <b>Soal</b> pada baris ujian untuk mengelola butir soal
                </span>
              )}
            </div>

            {/* Filter & Search Bar Toolbar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
              <div className="relative flex-1 sm:min-w-[190px]">
                <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[11px]" />
                <input
                  type="text"
                  placeholder="Cari mapel, kelas, ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-full pl-7 pr-6 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500 outline-none transition-all"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                  >
                    <i className="fas fa-times" />
                  </button>
                )}
              </div>

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="h-8 text-xs px-2 bg-slate-50 border border-slate-200 rounded-lg font-medium outline-none focus:border-blue-500 text-slate-700"
              >
                <option value="ALL">Semua Status</option>
                <option value="Aktif">Aktif</option>
                <option value="Non-Aktif">Non-Aktif</option>
                <option value="Completed">Completed</option>
              </select>

              {/* Class Filter */}
              <select
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="h-8 text-xs px-2 bg-slate-50 border border-slate-200 rounded-lg font-medium outline-none focus:border-blue-500 text-slate-700"
              >
                <option value="ALL">Semua Kelas</option>
                {listKelas.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Table Daftar Ujian */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
            {loading ? (
              <div className="p-12 text-center text-slate-400 space-y-2">
                <i className="fas fa-circle-notch fa-spin text-3xl text-blue-500" />
                <p className="text-xs">Memuat data ujian...</p>
              </div>
            ) : filteredExams.length === 0 ? (
              <div className="p-12 text-center text-slate-400 space-y-2">
                <i className="fas fa-folder-open text-4xl text-slate-300 block mb-1" />
                <p className="text-sm font-semibold text-slate-600">Tidak ada jadwal ujian</p>
                <p className="text-xs text-slate-400">
                  {searchQuery || statusFilter !== 'ALL' || classFilter !== 'ALL'
                    ? 'Tidak ada hasil yang sesuai dengan filter pencarian.'
                    : 'Klik "Buat Ujian Baru" untuk memulai.'}
                </p>
              </div>
            ) : (
              <table className="table-modern w-full min-w-[620px]">
                <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                  <tr>
                    <th className="w-10 text-center">
                      <input
                        type="checkbox"
                        checked={isAllExamsSelected}
                        onChange={toggleSelectAllExams}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        title="Pilih / Batalkan Semua Jadwal Ujian"
                      />
                    </th>
                    <th>Mata Pelajaran</th>
                    <th>Kelas</th>
                    <th>Status & Waktu</th>
                    <th>PIN Ujian</th>
                    <th className="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExams.map((exam) => {
                    const isSelected = activeExamId === exam.exam_id;
                    const isChecked = selectedExamIds.has(exam.exam_id);
                    return (
                      <tr
                        key={exam.exam_id}
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-blue-50/80 border-l-4 border-l-blue-600'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectSingleExam(exam.exam_id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                        </td>
                        <td>
                          <div className="font-bold text-slate-800 text-sm leading-tight">
                            {exam.subject}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5 font-mono">
                            <span>{exam.exam_id}</span>
                            <span>•</span>
                            <span className="text-slate-600 font-sans">{exam.duration} menit</span>
                          </div>
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1 max-w-[140px]">
                            {String(exam.kelas || '')
                              .split(',')
                              .map((k) => k.trim())
                              .filter(Boolean)
                              .map((k) => (
                                <span
                                  key={k}
                                  className="text-[10px] bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-semibold border border-blue-200/50"
                                >
                                  {k}
                                </span>
                              ))}
                          </div>
                        </td>
                        <td>
                          <div className="space-y-1">
                            <span
                              className={`badge text-[10px] font-bold px-2 py-0.5 rounded-full inline-block ${statusBadge(
                                exam.status
                              )}`}
                            >
                              {exam.status}
                            </span>
                            <div className="text-[10px] text-slate-400 leading-tight">
                              {new Date(exam.start_date).toLocaleDateString('id-ID', {
                                day: '2-digit',
                                month: 'short',
                              })}{' '}
                              {new Date(exam.start_date).toLocaleTimeString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="space-y-1">
                            <code className="bg-slate-100 text-slate-800 px-2 py-0.5 rounded text-xs font-mono font-bold tracking-wider inline-block border border-slate-200">
                              {exam.dynamic_pin || '------'}
                            </code>
                            <div className="text-[10px] text-slate-400">
                              {exam.dynamic_pin_phase === 'initial' ? 'Berakhir:' : 'Ganti:'}{' '}
                              <span className="font-semibold text-slate-600">
                                {formatPinExpiry(exam.dynamic_pin_expires_at)}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            {/* Tombol Kelola Soal */}
                            <button
                              onClick={() => isSelected ? setActiveExamId(null) : openQuestionsPanel(exam.exam_id)}
                              title={isSelected ? 'Tutup Tampilan Soal' : 'Kelola & Lihat Soal'}
                              className={`p-1.5 rounded-lg transition-all text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                                isSelected
                                  ? 'bg-blue-600 text-white shadow-sm'
                                  : 'bg-blue-50 text-blue-600 hover:bg-blue-100'
                              }`}
                            >
                              <i className={`fas ${isSelected ? 'fa-times' : 'fa-list-ol'}`} />
                              <span className="hidden sm:inline">{isSelected ? 'Tutup' : 'Soal'}</span>
                            </button>

                            {/* Tombol Kloning / Duplikasi */}
                            <button
                              onClick={() => openCloneModal(exam)}
                              title="Duplikat / Kloning Ujian ini beserta soalnya"
                              className="p-1.5 rounded-lg hover:bg-purple-50 text-purple-600 transition-all text-xs"
                            >
                              <i className="fas fa-copy" />
                            </button>

                            {/* Tombol Edit */}
                            <button
                              onClick={() => openEditExam(exam)}
                              title="Edit Pengaturan Jadwal"
                              className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-600 transition-all text-xs"
                            >
                              <i className="fas fa-edit" />
                            </button>

                            {/* Tombol Hapus */}
                            <button
                              onClick={() => deleteExam(exam)}
                              title="Hapus Ujian Ini"
                              className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 transition-all text-xs cursor-pointer"
                            >
                              <i className="fas fa-trash" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Kolom Kanan: Panel Kelola Butir Soal (Hanya tampil saat ujian dipilih agar tabel tidak sempit) */}
        {activeExamId && (
        <div className="lg:col-span-5 dash-card dash-card-table flex-1 min-h-0 flex flex-col">
          {/* Header Panel Soal */}
          <div className="flex-shrink-0 p-2.5 border-b border-slate-100 space-y-1.5 bg-white/95 z-10">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-slate-800 font-heading flex items-center gap-1.5 text-sm min-w-0">
                <i className="fas fa-tasks text-purple-600 flex-shrink-0 text-xs" />
                <span className="truncate">{activeExam ? `${activeExam.subject}` : 'Soal Ujian'}</span>
                <span className="bg-purple-100 text-purple-700 text-[11px] font-bold px-2 py-0.5 rounded-full flex-shrink-0">
                  {questions.length} Butir
                </span>
              </h2>
              {activeExam && (
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => deleteExam(activeExam)}
                    className="px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-600 text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer"
                    title="Hapus Jadwal Ujian Ini"
                  >
                    <i className="fas fa-trash-alt text-[10px]" />
                    <span className="hidden sm:inline">Hapus</span>
                  </button>
                  <button
                    onClick={() => setActiveExamId(null)}
                    className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-500 hover:text-slate-700 text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer"
                    title="Tutup Panel Soal"
                  >
                    <i className="fas fa-times" />
                    <span className="hidden sm:inline">Tutup</span>
                  </button>
                </div>
              )}
            </div>

            {/* Tombol Aksi Soal */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={openNewQuestion}
                className="flex-1 btn-primary h-7 text-xs px-2.5 flex items-center justify-center gap-1 rounded-lg font-semibold shadow-sm"
              >
                <i className="fas fa-plus text-[10px]" />
                <span>Tambah Soal</span>
              </button>
              <button
                onClick={openImportBankModal}
                className="flex-1 h-7 px-2.5 rounded-lg bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200/80 text-xs font-semibold flex items-center justify-center gap-1 transition-all active:scale-95"
                title="Impor paket soal langsung dari Bank Soal"
              >
                <i className="fas fa-file-import text-[10px]" />
                <span>Tarik Bank Soal</span>
              </button>
            </div>
          </div>

          {/* List Butir Soal */}
          <div className="flex-1 min-h-0 overflow-y-auto">
            {questions.length === 0 ? (
              <div className="p-8 text-center text-slate-400 space-y-2.5">
                <i className="fas fa-clipboard-question text-3xl text-slate-300 block mb-1" />
                <p className="text-sm font-semibold text-slate-600">Belum ada butir soal di ujian ini</p>
                <p className="text-xs text-slate-400 max-w-xs mx-auto">
                  Tambahkan soal manual atau tarik instan dari Bank Soal.
                </p>
                <div className="flex justify-center gap-2 pt-1">
                  <button
                    onClick={openImportBankModal}
                    className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-semibold transition-all"
                  >
                    <i className="fas fa-file-import mr-1" /> Tarik dari Bank Soal
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {questions.map((q, idx) => (
                  <div key={q.question_id} className="p-2.5 hover:bg-slate-50 transition-all">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-xs font-bold text-slate-400 font-mono">#{idx + 1}</span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                            {q.type}
                          </span>
                          {q.type === 'Esai' ? (
                            <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                              Esai
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-amber-600">
                              {q.point} Poin
                            </span>
                          )}
                        </div>
                        <p
                          className="text-xs text-slate-700 line-clamp-2 leading-snug"
                          dangerouslySetInnerHTML={{
                            __html:
                              String(q.content || '')
                                .replace(/<[^>]*>/g, ' ')
                                .slice(0, 100) + '...',
                          }}
                        />
                      </div>
                      <div className="flex gap-0.5 flex-shrink-0">
                        <button
                          onClick={() => openCloneExamQModal(q)}
                          className="p-1.5 rounded-lg hover:bg-purple-50 text-purple-600 text-xs transition-colors cursor-pointer"
                          title="Kloning / Salin Soal ini ke Kelas Lain"
                        >
                          <i className="fas fa-copy" />
                        </button>
                        <button
                          onClick={() => openEditQuestion(q)}
                          className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-600 text-xs transition-colors"
                          title="Edit Butir Soal"
                        >
                          <i className="fas fa-edit" />
                        </button>
                        <button
                          onClick={() => deleteQuestion(q.question_id)}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 text-xs transition-colors"
                          title="Hapus Butir Soal"
                        >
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
        )}
      </div>

      {/* MODAL 1: Buat / Edit Ujian */}
      {showExamModal && (
        <ModalWrapper onClose={() => !saving && setShowExamModal(false)} maxWidth="860px">
          <div className="flex flex-col max-h-[calc(100vh-48px)]">
            {/* Header Modal dengan Tombol Kembali */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-white flex-shrink-0">
              <div>
                <h3 className="text-lg sm:text-xl font-bold text-slate-800 font-heading">
                  {editExam ? 'Edit Jadwal Ujian' : 'Buat Jadwal Ujian Baru'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Atur mata pelajaran, alokasi kelas peserta, rentang jadwal, durasi, dan pengacakan soal.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowExamModal(false)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold transition-colors flex-shrink-0 disabled:opacity-50"
              >
                <i className="fas fa-arrow-left" />
                <span>Kembali</span>
              </button>
            </div>

            {/* Body Form (Scrollable) */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
              {examModalError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-start gap-2.5">
                  <i className="fas fa-exclamation-circle mt-0.5 flex-shrink-0" />
                  <span className="whitespace-pre-line">{examModalError}</span>
                </div>
              )}

              <div className="bg-slate-50/50 rounded-2xl p-5 sm:p-6 border border-slate-200 space-y-5">
                {/* Mata Pelajaran */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Mata Pelajaran <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={examForm.subject}
                    onChange={(e) => setExamForm((f) => ({ ...f, subject: e.target.value }))}
                    className="input-modern bg-white text-sm"
                  >
                    <option value="">-- Pilih Mata Pelajaran --</option>
                    {editExam && examForm.subject && !listMapel.includes(examForm.subject) && (
                      <option value={examForm.subject}>{examForm.subject} (Mapel Lama)</option>
                    )}
                    {listMapel.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Pilih Kelas multi-checkbox */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-sm font-semibold text-slate-700">
                      Kelas Peserta <span className="text-red-500">*</span>{' '}
                      <span className="text-blue-500 font-normal text-xs">(bisa pilih lebih dari satu)</span>
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setExamForm((f) => ({ ...f, kelasList: [...listKelas] }))}
                        className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold transition-colors"
                      >
                        Pilih Semua
                      </button>
                      <button
                        type="button"
                        onClick={() => setExamForm((f) => ({ ...f, kelasList: [] }))}
                        className="text-xs px-2.5 py-1 rounded-lg bg-slate-200/70 text-slate-600 hover:bg-slate-300 font-semibold transition-colors"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 p-3.5 bg-white rounded-xl border border-slate-200">
                    {listKelas.map((k) => {
                      const checked = examForm.kelasList.includes(k);
                      return (
                        <label
                          key={k}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer border-2 transition-all text-xs font-semibold select-none ${
                            checked
                              ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-blue-300 hover:bg-blue-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            className="sr-only"
                            onChange={() => toggleKelasExam(k)}
                          />
                          {checked && <i className="fas fa-check text-[10px]" />}
                          <span>{k}</span>
                        </label>
                      );
                    })}
                  </div>
                  {examForm.kelasList.length > 0 && (
                    <p className="text-xs text-blue-600 mt-2 font-medium flex items-center gap-1">
                      <i className="fas fa-users" />
                      <span>
                        Peserta Ujian: <strong>{examForm.kelasList.join(', ')}</strong> (
                        {examForm.kelasList.length} Kelas)
                      </span>
                    </p>
                  )}
                </div>

                {/* Waktu Mulai & Selesai */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      Waktu Mulai <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={examForm.date}
                      onChange={(e) => setExamForm((f) => ({ ...f, date: e.target.value }))}
                      className="input-modern bg-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      Waktu Selesai <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={examForm.endDate}
                      onChange={(e) => setExamForm((f) => ({ ...f, endDate: e.target.value }))}
                      className="input-modern bg-white text-sm"
                    />
                  </div>
                </div>

                {/* Durasi */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Durasi Pengerjaan (Menit) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    value={safeDuration}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      setExamForm((f) => ({
                        ...f,
                        duration: Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
                      }));
                    }}
                    className="input-modern bg-white text-sm"
                    min={1}
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    PIN ujian dinamis akan otomatis di-generate dan diamankan oleh sistem.
                  </p>
                </div>

                {/* Acak Soal */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">
                    Pengacakan Butir Soal (Shuffle Config)
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                    {(['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai'] as const).map((t) => (
                      <label
                        key={t}
                        className="flex items-center gap-2 cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50/50 transition-all"
                      >
                        <input
                          type="checkbox"
                          checked={(examForm.shuffleConfig as ShuffleConfig)?.[t] || false}
                          onChange={(e) =>
                            setExamForm((f) => ({
                              ...f,
                              shuffleConfig: {
                                ...(f.shuffleConfig as ShuffleConfig),
                                [t]: e.target.checked,
                              },
                            }))
                          }
                          className="rounded text-blue-600 focus:ring-blue-500"
                        />
                        <span>{t}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Sticky: Batal & Simpan */}
            <div className="flex flex-col-reverse sm:flex-row gap-3 px-5 py-4 border-t border-slate-200 bg-white flex-shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowExamModal(false)}
                className="w-full sm:flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 transition-colors text-sm disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={saveExam}
                disabled={saving}
                className="w-full sm:flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2 text-sm font-bold shadow-md shadow-blue-600/30"
              >
                {saving ? (
                  <>
                    <i className="fas fa-circle-notch fa-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <i className="fas fa-save" />
                    <span>Simpan Jadwal Ujian</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </ModalWrapper>
      )}

      {/* MODAL 2: Kloning / Duplikasi Ujian */}
      {showCloneModal && cloneExamSource && (
        <ModalWrapper onClose={() => setShowCloneModal(false)} maxWidth="640px">
          <div className="p-6 space-y-5">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-600 flex items-center justify-center text-lg">
                <i className="fas fa-copy" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-800 font-heading">
                  Duplikasi / Kloning Ujian
                </h3>
                <p className="text-xs text-slate-500">
                  Salin ujian <b>&quot;{cloneExamSource.subject}&quot;</b> beserta seluruh butir soalnya
                </p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
                <input
                  type="text"
                  value={cloneForm.subject}
                  onChange={(e) => setCloneForm((f) => ({ ...f, subject: e.target.value }))}
                  className="input-modern text-xs"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">
                    Target Kelas Baru <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setCloneForm((f) => ({ ...f, kelasList: [...listKelas] }))}
                    className="text-[11px] text-blue-600 hover:underline font-semibold"
                  >
                    Pilih Semua Kelas
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 p-3 bg-slate-50 rounded-xl border border-slate-200 max-h-36 overflow-y-auto">
                  {listKelas.map((k) => {
                    const checked = cloneForm.kelasList.includes(k);
                    return (
                      <label
                        key={k}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer border text-xs font-semibold transition-all select-none ${
                          checked
                            ? 'bg-purple-600 border-purple-600 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-purple-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          className="sr-only"
                          onChange={() => toggleKelasClone(k)}
                        />
                        {checked && <i className="fas fa-check text-[9px]" />}
                        <span>{k}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Waktu Mulai Baru</label>
                  <input
                    type="datetime-local"
                    value={cloneForm.date}
                    onChange={(e) => setCloneForm((f) => ({ ...f, date: e.target.value }))}
                    className="input-modern text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Waktu Selesai Baru</label>
                  <input
                    type="datetime-local"
                    value={cloneForm.endDate}
                    onChange={(e) => setCloneForm((f) => ({ ...f, endDate: e.target.value }))}
                    className="input-modern text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowCloneModal(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleExecuteClone}
                disabled={cloning}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {cloning ? (
                  <>
                    <i className="fas fa-circle-notch fa-spin" />
                    <span>Menduplikasi...</span>
                  </>
                ) : (
                  <>
                    <i className="fas fa-copy" />
                    <span>Duplikasi Sekarang</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </ModalWrapper>
      )}

      {/* MODAL 3: Tarik / Impor Soal dari Bank Soal */}
      {showImportBankModal && activeExam && (
        <ModalWrapper onClose={() => setShowImportBankModal(false)} maxWidth="780px">
          <div className="p-5 sm:p-6 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center text-lg">
                  <i className="fas fa-file-import" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-800 font-heading">
                    Tarik Soal dari Bank Soal
                  </h3>
                  <p className="text-xs text-slate-500">
                    Mata Pelajaran: <b className="text-slate-700">{activeExam.subject}</b>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowImportBankModal(false)}
                className="text-slate-400 hover:text-slate-600 w-8 h-8 rounded-lg flex items-center justify-center"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            {/* Filter Toolbar di dalam Modal */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex-shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleSelectAllBank}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors shadow-2xs cursor-pointer"
                >
                  {selectedBankIds.length >= filteredBankQuestions.length && filteredBankQuestions.length > 0
                    ? 'Batal Pilih Semua'
                    : `Pilih Semua (${filteredBankQuestions.length})`}
                </button>
                <span className="text-xs text-slate-500 font-medium">
                  Terpilih: <b className="text-purple-700">{selectedBankIds.length}</b> dari {filteredBankQuestions.length} butir
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Filter Sumber Kelas Bank Soal */}
                <div className="flex items-center gap-1.5 text-xs text-slate-600 font-semibold">
                  <span>Sumber:</span>
                  <select
                    value={bankClassFilter}
                    onChange={(e) => {
                      const newClass = e.target.value;
                      setBankClassFilter(newClass);
                      const matched = newClass === 'ALL'
                        ? bankQuestions
                        : bankQuestions.filter((q) => q.kelas === newClass);
                      setSelectedBankIds(matched.map((q) => String(q.bank_id || q.id)));
                    }}
                    className="text-xs py-1 px-2 bg-white border border-slate-200 rounded-lg outline-none font-bold text-blue-700 cursor-pointer shadow-2xs"
                  >
                    <option value="ALL">Semua Kelas ({bankQuestions.length} soal)</option>
                    {availableBankClasses.map((c) => (
                      <option key={c.kelas} value={c.kelas}>
                        Kelas {c.kelas} ({c.count} butir)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Filter Tipe Soal */}
                <select
                  value={bankTypeFilter}
                  onChange={(e) => setBankTypeFilter(e.target.value)}
                  className="text-xs py-1 px-2.5 bg-white border border-slate-200 rounded-lg outline-none font-medium text-slate-700 cursor-pointer shadow-2xs"
                >
                  <option value="ALL">Semua Tipe</option>
                  <option value="PG">Pilihan Ganda</option>
                  <option value="PG_KOMPLEKS">PG Kompleks</option>
                  <option value="BS">Benar/Salah</option>
                  <option value="JODOH">Menjodohkan</option>
                  <option value="Esai">Esai</option>
                </select>
              </div>
            </div>

            {/* Daftar Soal dari Bank Soal */}
            <div className="flex-1 overflow-y-auto min-h-[200px] max-h-[320px] border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
              {loadingBank ? (
                <div className="p-10 text-center text-slate-400 space-y-2">
                  <i className="fas fa-circle-notch fa-spin text-2xl text-purple-600" />
                  <p className="text-xs">Memuat data bank soal...</p>
                </div>
              ) : filteredBankQuestions.length === 0 ? (
                <div className="p-10 text-center text-slate-400 space-y-2">
                  <i className="fas fa-folder-open text-3xl text-slate-300 block mb-1" />
                  <p className="text-xs font-semibold text-slate-600">
                    Tidak ada butir soal di Bank Soal untuk mapel &quot;{activeExam.subject}&quot;
                    {bankClassFilter !== 'ALL' && ` pada Kelas ${bankClassFilter}`}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Silakan ubah filter Sumber Kelas di atas atau input soal di menu Bank Soal.
                  </p>
                </div>
              ) : (
                filteredBankQuestions.map((bq, idx) => {
                  const itemKey = String(bq.bank_id || bq.id);
                  const isChecked = selectedBankIds.includes(itemKey);
                  return (
                    <label
                      key={itemKey}
                      className={`p-3 flex items-start gap-3 cursor-pointer transition-colors ${
                        isChecked ? 'bg-purple-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelectBankId(itemKey)}
                        className="mt-0.5 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-bold text-slate-400 font-mono">#{idx + 1}</span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                            {bq.type}
                          </span>
                          {bq.kelas && (
                            <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">
                              Kelas {bq.kelas}
                            </span>
                          )}
                          {bq.type === 'Esai' ? (
                            <span className="text-[11px] text-slate-400 font-semibold bg-slate-100 px-1.5 py-0.5 rounded">
                              Manual
                            </span>
                          ) : (
                            <span className="text-[11px] text-amber-600 font-semibold">
                              {bq.point || 1} Poin
                            </span>
                          )}
                        </div>
                        <p
                          className="text-xs text-slate-700 line-clamp-2 leading-relaxed"
                          dangerouslySetInnerHTML={{
                            __html:
                              String(bq.content || '')
                                .replace(/<[^>]*>/g, ' ')
                                .slice(0, 120) + '...',
                          }}
                        />
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            {/* Distribusi Sekaligus ke Ujian Kelas Lain (Jika Ada Ujian Mapel Sama) */}
            {siblingExams.length > 0 && (
              <div className="bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200/80 rounded-xl p-3 space-y-2 flex-shrink-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                    <i className="fas fa-layer-group text-purple-600" />
                    Terapkan paket soal ini ke jadwal ujian kelas lain ({activeExam.subject}):
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (importTargetExamIds.length === siblingExams.length) {
                        setImportTargetExamIds([]);
                      } else {
                        setImportTargetExamIds(siblingExams.map((e) => e.exam_id));
                      }
                    }}
                    className="text-[11px] font-bold text-purple-700 hover:text-purple-900 bg-white px-2.5 py-0.5 rounded-lg border border-purple-200 shadow-2xs cursor-pointer self-start sm:self-auto transition-colors"
                  >
                    {importTargetExamIds.length === siblingExams.length
                      ? 'Batalkan Pilihan'
                      : `Pilih Semua (${siblingExams.length} Kelas Lain)`}
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-0.5">
                  {siblingExams.map((se) => {
                    const isChecked = importTargetExamIds.includes(se.exam_id);
                    return (
                      <label
                        key={se.exam_id}
                        className={`flex items-center gap-2 p-1.5 rounded-lg border text-xs cursor-pointer transition-all ${
                          isChecked
                            ? 'bg-purple-600 text-white border-purple-600 font-bold shadow-2xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-purple-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {
                            setImportTargetExamIds((prev) =>
                              prev.includes(se.exam_id)
                                ? prev.filter((id) => id !== se.exam_id)
                                : [...prev, se.exam_id]
                            );
                          }}
                          className="sr-only"
                        />
                        <i className={`fas ${isChecked ? 'fa-check-square' : 'fa-square'} text-xs`} />
                        <span className="truncate">Kelas {se.kelas}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Mode Import & Tombol Eksekusi */}
            <div className="border-t border-slate-100 pt-3 space-y-3 flex-shrink-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Metode Penambahan:</span>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer text-emerald-700 font-semibold">
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'replace'}
                      onChange={() => setImportMode('replace')}
                      className="text-emerald-600"
                    />
                    <span>Ganti Semua (Timpa Bersih - Direkomendasikan)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-600">
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'append'}
                      onChange={() => setImportMode('append')}
                      className="text-purple-600"
                    />
                    <span>Tambahkan ke Soal yang Ada</span>
                  </label>
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowImportBankModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecuteImportBank}
                  disabled={importingBank || selectedBankIds.length === 0}
                  className="flex-2 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {importingBank ? (
                    <>
                      <i className="fas fa-circle-notch fa-spin" />
                      <span>Mengimpor Soal ke Ujian...</span>
                    </>
                  ) : (
                    <>
                      <i className="fas fa-file-import" />
                      <span>
                        Impor {selectedBankIds.length} Soal
                        {importTargetExamIds.length > 0
                          ? ` ke ${1 + importTargetExamIds.length} Jadwal Ujian Sekaligus`
                          : ' ke Ujian Ini'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </ModalWrapper>
      )}

      {/* MODAL 4: Tambah / Edit Butir Soal */}
      {showQModal && (
        <ModalWrapper onClose={() => setShowQModal(false)} maxWidth="640px">
          <div className="p-6">
            <h3 className="text-lg font-bold text-slate-800 font-heading mb-4">
              {editQ ? 'Edit Butir Soal' : 'Tambah Butir Soal'}
            </h3>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Tipe Soal</label>
                  <select
                    value={qForm.type}
                    onChange={(e) => {
                      const nextType = e.target.value as Question['type'];
                      setQForm((f) => {
                        if (nextType === 'JODOH') {
                          const hasPairs =
                            Array.isArray(f.options) &&
                            (f.options as unknown[]).some((item) => item && typeof item === 'object');
                          return {
                            ...f,
                            type: nextType,
                            options: hasPairs ? f.options : [{ q: '', a: '' }, { q: '', a: '' }],
                          };
                        }
                        const stringOpts = Array.isArray(f.options)
                          ? (f.options as unknown[]).filter((item): item is string => typeof item === 'string')
                          : [];
                        return { ...f, type: nextType, options: stringOpts };
                      });
                    }}
                    className="input-modern"
                  >
                    <option value="PG">Pilihan Ganda</option>
                    <option value="PG_KOMPLEKS">PG Kompleks</option>
                    <option value="BS">Benar/Salah</option>
                    <option value="JODOH">Menjodohkan</option>
                    <option value="Esai">Esai</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    Bobot Nilai {qForm.type === 'Esai' && <span className="text-amber-600 font-normal text-xs">(tanpa bobot nilai)</span>}
                  </label>
                  <input
                    type="number"
                    value={qForm.type === 'Esai' ? '' : qForm.point}
                    disabled={qForm.type === 'Esai'}
                    onChange={(e) => setQForm((f) => ({ ...f, point: e.target.value }))}
                    className={`input-modern ${qForm.type === 'Esai' ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
                    min={1}
                    placeholder={qForm.type === 'Esai' ? 'Esai: tidak dinilai otomatis' : 'Bobot nilai (misal: 2)'}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Isi Soal</label>
                <textarea
                  value={String(qForm.content || '')}
                  onChange={(e) => setQForm((f) => ({ ...f, content: e.target.value }))}
                  rows={4}
                  className="w-full input-modern resize-y"
                  placeholder="Tulis isi soal di sini..."
                  style={{ userSelect: 'text' } as React.CSSProperties}
                />
              </div>

              {/* Gambar Soal (Opsional) */}
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  Gambar Soal <span className="text-slate-400 font-normal">(opsional - untuk soal bergambar)</span>
                </label>
                {qForm.image_url ? (
                  <div className="relative inline-block">
                    <img
                      src={qForm.image_url}
                      alt="Preview Gambar Soal"
                      className="max-h-40 rounded-xl border border-slate-200 object-contain bg-slate-50"
                    />
                    <button
                      type="button"
                      onClick={() => setQForm((f) => ({ ...f, image_url: '' }))}
                      className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 text-white rounded-full text-xs flex items-center justify-center hover:bg-red-600 shadow-sm cursor-pointer"
                      title="Hapus gambar"
                    >
                      <i className="fas fa-times" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <label
                      className={`flex items-center gap-3 px-4 py-3 rounded-xl border-2 border-dashed cursor-pointer transition-all w-fit ${
                        uploadingQImage
                          ? 'border-purple-300 bg-purple-50'
                          : 'border-slate-300 hover:border-purple-400 hover:bg-purple-50/50'
                      }`}
                    >
                      {uploadingQImage ? (
                        <>
                          <i className="fas fa-circle-notch fa-spin text-purple-600" />
                          <span className="text-sm text-purple-700 font-semibold">Mengupload...</span>
                        </>
                      ) : (
                        <>
                          <i className="fas fa-image text-slate-400 text-lg" />
                          <span className="text-sm text-slate-600 font-semibold">Upload Gambar Soal</span>
                          <span className="text-xs text-slate-400">JPG, PNG, WebP (Maks 5MB)</span>
                        </>
                      )}
                      <input
                        ref={qImageFileRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleUploadQImage}
                        disabled={uploadingQImage}
                      />
                    </label>
                    <div className="flex items-center gap-2 max-w-md">
                      <span className="text-xs text-slate-400">atau URL:</span>
                      <input
                        type="text"
                        placeholder="https://..."
                        value={qForm.image_url || ''}
                        onChange={(e) => setQForm((f) => ({ ...f, image_url: e.target.value }))}
                        className="input-modern text-xs py-1.5 px-2.5 flex-1"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Cakupan Kelas / Pemisahan Soal jika Ujian Gabungan Multi-Kelas */}
              {(() => {
                const examClasses = String(activeExam?.kelas || '')
                  .split(',')
                  .map((k) => k.trim())
                  .filter(Boolean);
                if (examClasses.length <= 1) return null;

                return (
                  <div className="p-3.5 bg-purple-50/90 border border-purple-200 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-purple-950 flex items-center gap-1.5">
                        <i className="fas fa-code-branch text-purple-600" />
                        Cakupan Kelas untuk Soal Ini
                      </label>
                      <span className="text-[11px] bg-purple-200/70 text-purple-800 font-semibold px-2 py-0.5 rounded-full">
                        {examClasses.length} Kelas Gabungan
                      </span>
                    </div>
                    <p className="text-[11px] text-purple-800 leading-relaxed">
                      Jadwal ujian ini saat ini terhubung ke: <strong>{examClasses.join(', ')}</strong>.
                    </p>
                    <div className="space-y-2 pt-1 border-t border-purple-200/60">
                      <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="radio"
                          name="examQScope"
                          checked={qScopeMode === 'ALL'}
                          onChange={() => setQScopeMode('ALL')}
                          className="mt-0.5 text-purple-600 focus:ring-purple-500"
                        />
                        <div>
                          <span className="font-semibold text-slate-800">
                            Terapkan ke semua kelas ({examClasses.join(', ')})
                          </span>
                          <p className="text-[11px] text-slate-500">
                            Semua siswa di kelas tersebut akan mendapatkan soal ini.
                          </p>
                        </div>
                      </label>
                      <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="radio"
                          name="examQScope"
                          checked={qScopeMode === 'FORK'}
                          onChange={() => setQScopeMode('FORK')}
                          className="mt-0.5 text-purple-600 focus:ring-purple-500"
                        />
                        <div className="flex-1">
                          <span className="font-semibold text-purple-900">
                            Pisahkan hanya untuk 1 kelas saja (Pecah Ujian)
                          </span>
                          <p className="text-[11px] text-slate-500 mb-1.5">
                            Kelas lain tetap menggunakan soal asli tanpa perubahan. Sistem akan otomatis memisahkan jadwal ujian khusus untuk kelas yang dipilih.
                          </p>
                          {qScopeMode === 'FORK' && (
                            <div className="mt-1 flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-700">Pilih Kelas:</span>
                              <select
                                value={forkTargetClass}
                                onChange={(e) => setForkTargetClass(e.target.value)}
                                className="input-modern text-xs py-1 px-2.5 max-w-xs font-semibold"
                              >
                                {examClasses.map((cls) => (
                                  <option key={cls} value={cls}>
                                    Kelas {cls}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      </label>
                    </div>
                  </div>
                );
              })()}

              {/* Tambahkan / Gantikan Soal ke Kelas Lain (Sinkronisasi Soal Sejenjang) */}
              {editQ && (() => {
                const currentExamClasses = String(activeExam?.kelas || '')
                  .split(',')
                  .map((k) => k.trim())
                  .filter(Boolean);
                const currentJenjang = extractJenjangKelas(currentExamClasses[0] || '');
                // Kelas-kelas lain di jenjang yang sama yang belum masuk di jadwal ujian ini
                const otherClasses = listKelas.filter((k) => {
                  if (currentExamClasses.includes(k)) return false;
                  if (currentJenjang) return extractJenjangKelas(k) === currentJenjang;
                  return true;
                });

                if (otherClasses.length === 0) return null;

                return (
                  <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                        <i className="fas fa-sync-alt text-blue-600" />
                        Terapkan / Gantikan juga ke Kelas Lain
                      </label>
                      <span className="text-[11px] bg-blue-200/70 text-blue-800 font-semibold px-2 py-0.5 rounded-full">
                        {otherClasses.length} Kelas Sejenjang
                      </span>
                    </div>
                    <p className="text-[11px] text-blue-700 leading-relaxed">
                      Pilih kelas lain jika ingin soal yang diperbarui ini otomatis ditambahkan atau <strong>menggantikan soal sebelumnya</strong> pada kelas tersebut:
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {otherClasses.map((cls) => {
                        const isChecked = syncTargetClasses.includes(cls);
                        return (
                          <label
                            key={cls}
                            className={`text-xs px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                              isChecked
                                ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                                : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {
                                setSyncTargetClasses((prev) =>
                                  prev.includes(cls) ? prev.filter((c) => c !== cls) : [...prev, cls]
                                );
                              }}
                              className="sr-only"
                            />
                            {isChecked && <i className="fas fa-check text-[10px]" />}
                            Kelas {cls}
                          </label>
                        );
                      })}
                    </div>
                    {syncTargetClasses.length > 0 && (
                      <p className="text-[11px] text-blue-900 font-medium pt-1 border-t border-blue-200/60 flex items-center gap-1.5">
                        <i className="fas fa-check-circle text-blue-600" />
                        Soal sebelumnya pada kelas <strong>{syncTargetClasses.join(', ')}</strong> otomatis tergantikan dengan soal baru ini saat disimpan.
                      </p>
                    )}
                  </div>
                );
              })()}

              {(qForm.type === 'PG' || qForm.type === 'PG_KOMPLEKS' || qForm.type === 'BS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    {qForm.type === 'BS' ? 'Pernyataan Benar/Salah' : 'Opsi Jawaban'}{' '}
                    <span className="text-slate-400 font-normal">(satu per baris)</span>
                  </label>
                  <textarea
                    value={Array.isArray(qForm.options) ? (qForm.options as string[]).join('\n') : ''}
                    onChange={(e) => setQForm((f) => ({ ...f, options: e.target.value.split('\n') }))}
                    rows={4}
                    className="w-full input-modern resize-y"
                    placeholder={qForm.type === 'BS' ? 'Pernyataan 1\nPernyataan 2\nPernyataan 3' : 'Opsi A\nOpsi B\nOpsi C\nOpsi D\nOpsi E'}
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
              )}
              {qForm.type === 'JODOH' && (() => {
                const pairs: JodohPair[] = Array.isArray(qForm.options) && (qForm.options as unknown[]).some((p) => p && typeof p === 'object')
                  ? (qForm.options as JodohPair[])
                  : [{ q: '', a: '' }, { q: '', a: '' }];
                return (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-sm font-semibold text-slate-600">
                        Pasangan Soal <span className="text-slate-400 font-normal">(min. 2)</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setQForm((f) => ({ ...f, options: [...pairs, { q: '', a: '' }] }))}
                        className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold"
                      >
                        + Tambah Baris
                      </button>
                    </div>
                    <div className="space-y-2">
                      {pairs.map((pair, idx) => (
                        <div key={idx} className="grid grid-cols-2 gap-2 items-center">
                          <input
                            type="text"
                            value={String(pair.q || '')}
                            onChange={(e) => {
                              const next = pairs.map((p, i) => (i === idx ? { ...p, q: e.target.value } : p));
                              setQForm((f) => ({ ...f, options: next }));
                            }}
                            className="input-modern text-sm"
                            placeholder={`Pertanyaan ${idx + 1}`}
                            style={{ userSelect: 'text' } as React.CSSProperties}
                          />
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={String(pair.a || '')}
                              onChange={(e) => {
                                const next = pairs.map((p, i) => (i === idx ? { ...p, a: e.target.value } : p));
                                setQForm((f) => ({ ...f, options: next }));
                              }}
                              className="input-modern text-sm flex-1"
                              placeholder={`Jawaban ${idx + 1}`}
                              style={{ userSelect: 'text' } as React.CSSProperties}
                            />
                            {pairs.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setQForm((f) => ({ ...f, options: pairs.filter((_, i) => i !== idx) }))}
                                className="px-2 py-1 rounded-lg text-red-500 hover:bg-red-50 text-xs"
                                title="Hapus baris"
                              >
                                <i className="fas fa-times" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
              {(qForm.type === 'PG' || qForm.type === 'PG_KOMPLEKS' || qForm.type === 'BS') && (
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">Kunci Jawaban</label>
                  <input
                    type="text"
                    value={String(qForm.correct_answer || '')}
                    onChange={(e) => setQForm((f) => ({ ...f, correct_answer: e.target.value }))}
                    className="input-modern"
                    placeholder='PG: teks/huruf (A-E) | BS: {"0":"Benar","1":"Salah"}'
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
              )}
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={qForm.is_required !== false}
                  onChange={(e) => setQForm((f) => ({ ...f, is_required: e.target.checked }))}
                />
                <span className="text-sm text-slate-600 font-medium">Wajib dijawab</span>
              </label>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                type="button"
                onClick={() => setShowQModal(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={saveQuestion}
                disabled={saving}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {saving ? (
                  <>
                    <i className="fas fa-circle-notch fa-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <span>Simpan Soal</span>
                )}
              </button>
            </div>
          </div>
        </ModalWrapper>
      )}

      {/* MODAL 5: Kloning Butir Soal ke Kelas / Ujian Lain */}
      {cloneExamQ && (
        <ModalWrapper onClose={() => setCloneExamQ(null)} maxWidth="max-w-lg">
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-copy text-purple-600" />
                Kloning Butir Soal ke Kelas / Ujian Lain
              </h3>
              <button
                type="button"
                onClick={() => setCloneExamQ(null)}
                className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
              >
                <i className="fas fa-times text-xs" />
              </button>
            </div>

            {/* Info Soal Sumber */}
            <div className="p-3 bg-purple-50/80 border border-purple-200/80 rounded-xl space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-purple-950">
                  {activeExam?.subject}
                </span>
                <span className="bg-purple-200/80 text-purple-900 font-bold px-2 py-0.5 rounded-full">
                  Ujian Saat Ini: Kelas {activeExam?.kelas}
                </span>
              </div>
              <p
                className="text-xs text-slate-700 line-clamp-3 leading-relaxed"
                dangerouslySetInnerHTML={{
                  __html:
                    String(cloneExamQ.content || '')
                      .replace(/<[^>]*>/g, ' ')
                      .slice(0, 140) + '...',
                }}
              />
              {cloneExamQ.image_url && (
                <div className="pt-1">
                  <img
                    src={cloneExamQ.image_url}
                    alt="Preview"
                    className="max-h-24 rounded-lg border border-purple-200 object-contain bg-white"
                  />
                </div>
              )}
            </div>

            {/* Pilihan Kelas Tujuan */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Pilih Kelas Tujuan Kloning:
                </label>
                {(() => {
                  const currentExamClasses = String(activeExam?.kelas || '')
                    .split(',')
                    .map((k) => k.trim())
                    .filter(Boolean);
                  const currentJenjang = extractJenjangKelas(currentExamClasses[0] || '');
                  const siblingClasses = listKelas.filter((k) => {
                    if (currentExamClasses.includes(k)) return false;
                    if (currentJenjang) return extractJenjangKelas(k) === currentJenjang;
                    return true;
                  });
                  return (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCloneExamQTargets(siblingClasses.length > 0 ? [...siblingClasses] : [...listKelas])
                        }
                        className="text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-600 font-semibold hover:bg-blue-100"
                      >
                        Pilih Sejenjang
                      </button>
                      <button
                        type="button"
                        onClick={() => setCloneExamQTargets([])}
                        className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold hover:bg-slate-200"
                      >
                        Reset
                      </button>
                    </div>
                  );
                })()}
              </div>

              <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 max-h-48 overflow-y-auto">
                {listKelas.map((k) => {
                  const isCurrent = String(activeExam?.kelas || '')
                    .split(',')
                    .map((c) => c.trim())
                    .includes(k);
                  const isChecked = cloneExamQTargets.includes(k);
                  return (
                    <label
                      key={k}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 transition-all text-xs font-semibold select-none cursor-pointer ${
                        isCurrent
                          ? 'opacity-40 border-slate-200 text-slate-400 cursor-not-allowed'
                          : isChecked
                          ? 'bg-purple-600 border-purple-600 text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-purple-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={isCurrent}
                        className="sr-only"
                        onChange={() => {
                          if (isCurrent) return;
                          setCloneExamQTargets((prev) =>
                            prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
                          );
                        }}
                      />
                      {isChecked && <i className="fas fa-check text-[10px]" />}
                      Kelas {k}
                      {isCurrent && <span className="text-[10px] font-normal">(Asal)</span>}
                    </label>
                  );
                })}
              </div>

              {cloneExamQTargets.length > 0 && (
                <p className="text-[11px] text-purple-700 font-medium pt-1">
                  <i className="fas fa-info-circle mr-1" />
                  Soal ini akan disalin ke ujian kelas: <strong>{cloneExamQTargets.join(', ')}</strong>. Jika di kelas tujuan sudah ada soal lama dengan teks yang sama, soal tersebut akan otomatis diperbarui.
                </p>
              )}
            </div>

            {/* Tombol Aksi */}
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setCloneExamQ(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleExecuteCloneExamQ}
                disabled={cloningExamQ || cloneExamQTargets.length === 0}
                className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {cloningExamQ ? (
                  <>
                    <i className="fas fa-circle-notch fa-spin" />
                    <span>Mengkloning...</span>
                  </>
                ) : (
                  <>
                    <i className="fas fa-copy" />
                    <span>Kloning ke {cloneExamQTargets.length} Kelas</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </ModalWrapper>
      )}

      {/* Modal Hapus Berdasarkan Mapel Ujian */}
      {showDeleteSubjectModal && (
        <ModalWrapper onClose={() => !deletingExamsBulk && setShowDeleteSubjectModal(false)}>
          <div className="p-5 sm:p-6 space-y-4 max-w-lg w-full">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-100 text-red-600 flex items-center justify-center text-sm font-bold flex-shrink-0">
                  <i className="fas fa-trash-alt" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 font-heading text-base">
                    Hapus Seluruh Jadwal Mapel
                  </h3>
                  <p className="text-xs text-slate-500">
                    Hapus seluruh jadwal kelas, butir soal, dan respons untuk mapel terpilih
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowDeleteSubjectModal(false)}
                disabled={deletingExamsBulk}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-all cursor-pointer"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Pilih Mata Pelajaran:
                </label>
                <select
                  value={selectedSubjectToDelete}
                  onChange={(e) => setSelectedSubjectToDelete(e.target.value)}
                  disabled={deletingExamsBulk}
                  className="w-full text-sm py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none focus:border-red-500 focus:bg-white text-slate-800 transition-all"
                >
                  <option value="">-- Pilih Mata Pelajaran --</option>
                  {uniqueExamSubjects.map((sub) => (
                    <option key={sub.subject} value={sub.subject}>
                      {sub.subject} ({sub.count} jadwal kelas)
                    </option>
                  ))}
                </select>
              </div>

              {(() => {
                const subInfo = uniqueExamSubjects.find((s) => s.subject === selectedSubjectToDelete);
                if (!subInfo) return null;
                const classesArr = Array.from(subInfo.classes);
                return (
                  <div className="bg-red-50/70 border border-red-200 rounded-xl p-3.5 space-y-2 text-xs">
                    <div className="font-bold text-red-800 flex items-center gap-1.5">
                      <i className="fas fa-info-circle text-red-600" />
                      Ringkasan Data yang Akan Dihapus:
                    </div>
                    <ul className="list-disc list-inside space-y-1 text-slate-700 pl-1">
                      <li>
                        <strong>Mata Pelajaran:</strong> {subInfo.subject}
                      </li>
                      <li>
                        <strong>Total Jadwal:</strong> {subInfo.count} jadwal ujian
                      </li>
                      <li>
                        <strong>Kelas Terkait:</strong>{' '}
                        <span className="font-semibold text-slate-800">
                          {classesArr.length > 0 ? classesArr.join(', ') : '-'}
                        </span>
                      </li>
                      <li>
                        <strong>Butir Soal & Jawaban:</strong> Semua butir soal, pilihan jawaban, log, dan lembar jawaban siswa pada mapel ini akan ikut terhapus permanen.
                      </li>
                    </ul>
                  </div>
                );
              })()}

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-800 flex items-start gap-2">
                <i className="fas fa-exclamation-triangle text-amber-600 flex-shrink-0 mt-0.5" />
                <span>
                  Perhatian: Tindakan ini <strong>tidak dapat dibatalkan</strong>. Sistem akan meminta konfirmasi pengetikan nama mapel untuk mencegah ketidaksengajaan.
                </span>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowDeleteSubjectModal(false)}
                disabled={deletingExamsBulk}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-all cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteBySubject}
                disabled={deletingExamsBulk || !selectedSubjectToDelete}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-md shadow-red-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {deletingExamsBulk ? (
                  <>
                    <i className="fas fa-circle-notch fa-spin" />
                    <span>Menghapus...</span>
                  </>
                ) : (
                  <>
                    <i className="fas fa-trash-alt" />
                    <span>Hapus Semua Jadwal Mapel</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </ModalWrapper>
      )}
    </div>
  );
}
