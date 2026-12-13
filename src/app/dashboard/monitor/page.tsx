'use client';
// src/app/dashboard/monitor/page.tsx - Monitor Ujian Real-time

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { SessionUser, Question } from '@/types';
import { isAdminOrKepsekRole } from '@/lib/role-access';

interface ExamMonitor {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
  duration: number;
  pin: string;
  dynamic_pin?: string;
  dynamic_pin_phase?: 'initial' | 'dynamic';
  initial_pin?: string;
  dynamic_pin_expires_at?: string;
}

interface StudentStatus {
  response_id: string;
  user_id: string;
  nama: string;
  kelas: string;
  exam_id: string;
  status: 'In Progress' | 'Completed' | 'Curang' | 'Belum Mulai';
  start_time: string;
  submit_time?: string;
  score: number;
  violation_count?: number;
  answers_count?: number;
  total_questions?: number;
}

interface AuditDistributionItem {
  user_id: string;
  nama: string;
  kelas: string;
  status: 'In Progress' | 'Completed' | 'Curang' | 'Belum Mulai';
  start_time: string;
  has_audit: boolean;
  snapshot_time: string;
  random_mode: 'full' | 'off' | 'unknown';
  question_seed: number | null;
  total_questions: number;
  question_order: string[];
  option_order_count: number;
  option_order_by_question: Record<string, number[]>;
}

interface ActiveExamSummary {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
  duration: number;
  total_students: number;
  in_progress: number;
  completed: number;
  curang: number;
  belum_mulai: number;
}

interface ActiveExamSummaryTotals {
  total_exams: number;
  total_students: number;
  in_progress: number;
  completed: number;
  curang: number;
  belum_mulai: number;
}

const STATUS_CONFIG = {
  'In Progress': { color: 'bg-blue-100 text-blue-700 border-blue-200',   icon: 'fa-clock',          label: 'Sedang Ujian' },
  'Completed':   { color: 'bg-green-100 text-green-700 border-green-200', icon: 'fa-check-circle',   label: 'Selesai'      },
  'Curang':      { color: 'bg-red-100 text-red-700 border-red-200',       icon: 'fa-exclamation-triangle', label: 'Curang'  },
  'Belum Mulai': { color: 'bg-slate-100 text-slate-500 border-slate-200', icon: 'fa-hourglass-start', label: 'Belum Mulai'},
};

export default function MonitorPage() {
  const [session, setSession]             = useState<SessionUser | null>(null);
  const [exams, setExams]                 = useState<ExamMonitor[]>([]);
  const [selectedExam, setSelectedExam]   = useState<ExamMonitor | null>(null);
  const [students, setStudents]           = useState<StudentStatus[]>([]);
  const [monitorMode, setMonitorMode]     = useState<'single' | 'all-active'>('single');
  const [showExamSelector, setShowExamSelector] = useState(true);
  const [activeExamSummary, setActiveExamSummary] = useState<ActiveExamSummary[]>([]);
  const [activeSummaryTotals, setActiveSummaryTotals] = useState<ActiveExamSummaryTotals | null>(null);
  const [loadingExams, setLoadingExams]   = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [loadingActiveSummary, setLoadingActiveSummary] = useState(false);
  const [resetting, setResetting]         = useState<string | null>(null);
  const [completingBulk, setCompletingBulk] = useState(false);
  const [search, setSearch]               = useState('');
  const [filterStatus, setFilterStatus]   = useState('');
  const [filterKelas, setFilterKelas]     = useState('');
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(30);
  const [countdown, setCountdown]         = useState<number>(15);
  const [lastRefresh, setLastRefresh]     = useState<Date | null>(null);
  const [lastSummaryRefresh, setLastSummaryRefresh] = useState<Date | null>(null);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditItems, setAuditItems] = useState<AuditDistributionItem[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditSummary, setAuditSummary] = useState<{ total_students: number; with_audit: number; without_audit: number } | null>(null);
  const [auditError, setAuditError] = useState('');
  const [expandedAuditUser, setExpandedAuditUser] = useState<string | null>(null);
  const [cleaningLegacyLogs, setCleaningLegacyLogs] = useState(false);
  const [pruningExpiredLogs, setPruningExpiredLogs] = useState(false);
  const [cleaningLocalCache, setCleaningLocalCache] = useState(false);

  // States untuk Fitur Kelola & Hapus Soal Ujian (Superadmin / Admin)
  const [showQuestionsModal, setShowQuestionsModal] = useState(false);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [questionsExam, setQuestionsExam] = useState<ExamMonitor | null>(null);
  const [examQuestions, setExamQuestions] = useState<Question[]>([]);
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionTypeFilter, setQuestionTypeFilter] = useState('');
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<Set<string>>(new Set());
  const [selectedStudentResponseIds, setSelectedStudentResponseIds] = useState<Set<string>>(new Set());
  const [bulkStudentAction, setBulkStudentAction] = useState<'reset' | 'complete' | 'force-submit' | null>(null);
  const [deletingQuestionId, setDeletingQuestionId] = useState<string | null>(null);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [previewQuestionImage, setPreviewQuestionImage] = useState<string | null>(null);
  const [showUtilityMenu, setShowUtilityMenu] = useState(false);

  const requestSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const canMonitorAdminAccess = isAdminOrKepsekRole(session?.role);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (!isAdminOrKepsekRole(s.role)) return;
    void loadExams(s);
  }, []);

  const loadActiveSummary = useCallback(async (
    s: SessionUser,
    examSource: ExamMonitor[],
    opts: { silent?: boolean } = {}
  ) => {
    const { silent = false } = opts;
    if (!silent) setLoadingActiveSummary(true);
    try {
      const activeExamIds = examSource
        .filter((exam) => String(exam.status || '').toLowerCase() === 'aktif')
        .map((exam) => String(exam.exam_id || '').trim())
        .filter(Boolean);

      if (activeExamIds.length === 0) {
        setActiveExamSummary([]);
        setActiveSummaryTotals({
          total_exams: 0,
          total_students: 0,
          in_progress: 0,
          completed: 0,
          curang: 0,
          belum_mulai: 0,
        });
        setLastSummaryRefresh(new Date());
        return;
      }

      const params = new URLSearchParams({
        userID: s.userID,
        token: s.token,
        examIds: activeExamIds.join(','),
      });
      const res = await fetch(`/api/monitor-active-summary?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(String(data?.message || 'Gagal memuat ringkasan ujian aktif.'));
      }

      const items = (Array.isArray(data.items) ? data.items : []).sort((a: ActiveExamSummary, b: ActiveExamSummary) => {
        const subCmp = String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' });
        if (subCmp !== 0) return subCmp;
        return String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { sensitivity: 'base' });
      });
      setActiveExamSummary(items);
      setActiveSummaryTotals(data.summary || null);
      setLastSummaryRefresh(new Date());
    } catch {
      if (!silent) {
        alert('Gagal memuat ringkasan semua ujian aktif.');
      }
    } finally {
      if (!silent) setLoadingActiveSummary(false);
    }
  }, []);

  async function loadExams(s: SessionUser) {
    setLoadingExams(true);
    try {
      const res  = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
      const data = await res.json();
      const active = (Array.isArray(data) ? data : [])
        .filter((e: ExamMonitor) => ['Aktif','aktif','Non-Aktif','Completed'].includes(e.status))
        .sort((a: ExamMonitor, b: ExamMonitor) => {
          const subCmp = String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' });
          if (subCmp !== 0) return subCmp;
          return String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { sensitivity: 'base' });
        });
      setExams(active);
      void loadActiveSummary(s, active, { silent: true });
      setSelectedExam(prev => {
        if (!prev) return prev;
        return active.find((exam: ExamMonitor) => exam.exam_id === prev.exam_id) || null;
      });
    } catch {
      setExams([]);
      setActiveExamSummary([]);
      setActiveSummaryTotals(null);
    } finally {
      setLoadingExams(false);
    }
  }

  const loadStudents = useCallback(async (
    s: SessionUser,
    exam: ExamMonitor,
    opts: { silent?: boolean } = {}
  ) => {
    const { silent = false } = opts;

    // Cegah request polling bertumpuk ketika koneksi lambat.
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const reqId = ++requestSeqRef.current;

    if (!silent) setLoadingStudents(true);
    try {
      const res = await fetch(`/api/monitor-students?userID=${s.userID}&token=${s.token}&examId=${exam.exam_id}`);
      const data = await res.json();

      // Abaikan response lawas jika sudah ada request baru.
      if (reqId !== requestSeqRef.current) return;
      const studentList = (Array.isArray(data) ? data : []).sort((a: StudentStatus, b: StudentStatus) => {
        const namaCmp = String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
        if (namaCmp !== 0) return namaCmp;
        return String(a.user_id || '').localeCompare(String(b.user_id || ''), 'id', { sensitivity: 'base' });
      });
      setStudents(studentList);
      setLastRefresh(new Date());
    } catch {
      if (!silent) {
        alert('Gagal memuat data monitor. Silakan coba refresh manual.');
      }
    } finally {
      inFlightRef.current = false;
      if (!silent) setLoadingStudents(false);
    }
  }, []);

  const loadAuditDistribution = useCallback(async (exam: ExamMonitor, opts: { silent?: boolean } = {}) => {
    if (!session) return;
    const { silent = false } = opts;
    if (!silent) setLoadingAudit(true);
    setAuditError('');
    try {
      const res = await fetch(`/api/monitor-audit-distribution?userID=${session.userID}&token=${session.token}&examId=${exam.exam_id}`);
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(String(data?.message || 'Gagal memuat audit distribusi.'));
      }
      const sortedAuditItems = (Array.isArray(data.items) ? data.items : []).sort((a: AuditDistributionItem, b: AuditDistributionItem) => {
        const namaCmp = String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
        if (namaCmp !== 0) return namaCmp;
        return String(a.user_id || '').localeCompare(String(b.user_id || ''), 'id', { sensitivity: 'base' });
      });
      setAuditItems(sortedAuditItems);
      setAuditSummary(data.summary || null);
    } catch (err) {
      const msg = String((err as Error)?.message || err || 'Gagal memuat audit distribusi.');
      setAuditItems([]);
      setAuditSummary(null);
      setAuditError(msg);
    } finally {
      if (!silent) setLoadingAudit(false);
    }
  }, [session]);

  // Auto-refresh timer effect (jeda saat tab di background untuk menghemat kuota request)
  useEffect(() => {
    if (!session || autoRefreshSec <= 0) return;
    setCountdown(autoRefreshSec);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setCountdown((prev) => {
        if (prev <= 1) {
          if (monitorMode === 'all-active') {
            void loadActiveSummary(session, exams, { silent: true });
          } else if (selectedExam) {
            void loadStudents(session, selectedExam, { silent: true });
          }
          return autoRefreshSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSec, session, monitorMode, selectedExam, exams, loadActiveSummary, loadStudents]);

  function exportToCSV() {
    if (!selectedExam || filtered.length === 0) {
      alert('Tidak ada data siswa untuk diekspor.');
      return;
    }
    const headers = [
      'No',
      'User ID',
      'Nama Siswa',
      'Kelas',
      'Status Ujian',
      'Progress Soal',
      'Nilai',
      'Waktu Mulai',
      'Waktu Selesai',
      'Jumlah Pelanggaran',
    ];
    const rows = filtered.map((s, idx) => [
      idx + 1,
      `="${s.user_id}"`,
      `"${s.nama.replace(/"/g, '""')}"`,
      `"${s.kelas}"`,
      `"${s.status}"`,
      `"${s.answers_count || 0}/${s.total_questions || 0}"`,
      s.score || 0,
      s.start_time ? `"${new Date(s.start_time).toLocaleString('id-ID')}"` : '"-"',
      s.submit_time ? `"${new Date(s.submit_time).toLocaleString('id-ID')}"` : '"-"',
      s.violation_count || 0,
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `Monitor_${selectedExam.subject.replace(/[^a-zA-Z0-9]/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function selectExam(exam: ExamMonitor) {
    setSelectedExam(exam);
    setStudents([]);
    setSelectedStudentResponseIds(new Set());
    setFilterKelas('');
    setShowAuditModal(false);
    setAuditItems([]);
    setAuditSummary(null);
    setAuditError('');
    setExpandedAuditUser(null);
    if (session) await loadStudents(session, exam);
  }

  async function openAuditModal() {
    if (!selectedExam) return;
    setShowAuditModal(true);
    setAuditSearch('');
    setExpandedAuditUser(null);
    await loadAuditDistribution(selectedExam);
  }

  async function cleanupLegacyLogs() {
    if (!session) return;
    setCleaningLegacyLogs(true);
    try {
      // Step 1: preview
      const previewRes = await fetch('/api/logs/cleanup-legacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          dryRun: true,
        }),
      });
      const previewData = await previewRes.json();
      if (!previewRes.ok || !previewData?.success) {
        alert(`Gagal preview cleanup log: ${String(previewData?.message || 'unknown error')}`);
        return;
      }

      const summary = previewData.summary || {};
      const upd = Number(summary.updated || 0);
      if (upd <= 0) {
        alert('Tidak ada log legacy yang perlu dibersihkan.');
        return;
      }

      const confirmText =
        `Ditemukan ${upd} log yang bisa dibersihkan.\n\n` +
        `- Violation rows: ${summary.updatedViolationRows || 0}\n` +
        `- Non-violation rows: ${summary.updatedNonViolationRows || 0}\n\n` +
        'Lanjutkan apply cleanup sekarang?';
      if (!confirm(confirmText)) return;

      // Step 2: apply
      const applyRes = await fetch('/api/logs/cleanup-legacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          dryRun: false,
        }),
      });
      const applyData = await applyRes.json();
      if (!applyRes.ok || !applyData?.success) {
        alert(`Gagal apply cleanup log: ${String(applyData?.message || 'unknown error')}`);
        return;
      }

      const done = applyData.summary || {};
      alert(
        `Cleanup log selesai.\n\n` +
        `- Updated: ${done.updated || 0}\n` +
        `- Error update: ${done.updateErrors || 0}\n` +
        `- Skipped: ${done.skipped || 0}`
      );

      if (selectedExam) {
        await loadStudents(session, selectedExam);
        if (showAuditModal) {
          await loadAuditDistribution(selectedExam, { silent: true });
        }
      }
    } catch {
      alert('Terjadi kesalahan saat cleanup log legacy.');
    } finally {
      setCleaningLegacyLogs(false);
    }
  }

  async function pruneExpiredLogs() {
    if (!session) return;
    setPruningExpiredLogs(true);
    try {
      const retentionViolationDays = 120;
      const retentionNonViolationDays = 30;

      const previewRes = await fetch('/api/logs/prune-expired', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          dryRun: true,
          retentionViolationDays,
          retentionNonViolationDays,
        }),
      });
      const previewData = await previewRes.json();
      if (!previewRes.ok || !previewData?.success) {
        alert(`Gagal preview prune log: ${String(previewData?.message || 'unknown error')}`);
        return;
      }

      const summary = previewData.summary || {};
      const candidates = Number(summary.candidates || 0);
      if (candidates <= 0) {
        alert('Tidak ada log kadaluarsa yang perlu dihapus.');
        return;
      }

      const confirmText =
        `Ditemukan ${candidates} log kadaluarsa.\n\n` +
        `- Violation candidates: ${summary.candidatesViolation || 0}\n` +
        `- Non-violation candidates: ${summary.candidatesNonViolation || 0}\n` +
        `- Retensi violation: ${summary.retentionViolationDays || retentionViolationDays} hari\n` +
        `- Retensi non-violation: ${summary.retentionNonViolationDays || retentionNonViolationDays} hari\n\n` +
        'Lanjutkan hapus permanen?';
      if (!confirm(confirmText)) return;

      const applyRes = await fetch('/api/logs/prune-expired', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          dryRun: false,
          retentionViolationDays,
          retentionNonViolationDays,
        }),
      });
      const applyData = await applyRes.json();
      if (!applyRes.ok || !applyData?.success) {
        alert(`Gagal prune log: ${String(applyData?.message || 'unknown error')}`);
        return;
      }

      const done = applyData.summary || {};
      alert(
        `Prune log selesai.\n\n` +
        `- Deleted: ${done.deleted || 0}\n` +
        `- Delete error: ${done.deleteErrors || 0}\n` +
        `- Total scanned: ${done.scanned || 0}`
      );
    } catch {
      alert('Terjadi kesalahan saat prune log kadaluarsa.');
    } finally {
      setPruningExpiredLogs(false);
    }
  }

  async function cleanServerLocalCache() {
    if (!session) return;
    setCleaningLocalCache(true);
    try {
      const previewRes = await fetch('/api/system/clean-local-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          dryRun: true,
        }),
      });
      const previewData = await previewRes.json();
      if (!previewRes.ok || !previewData?.success) {
        alert(`Gagal preview clean cache lokal: ${String(previewData?.message || 'unknown error')}`);
        return;
      }

      const targets = Array.isArray(previewData?.summary?.targets) ? previewData.summary.targets : [];
      const reclaimBytes = Number(previewData?.summary?.reclaimBytes || 0);
      if (targets.length === 0 || reclaimBytes <= 0) {
        alert('Tidak ada cache lokal server yang perlu dibersihkan.');
        return;
      }

      const mb = (bytes: number) => (Number(bytes || 0) / (1024 * 1024)).toFixed(2);
      const targetLines = targets
        .filter((t: { exists?: boolean }) => Boolean(t?.exists))
        .map((t: { label?: string; sizeBytes?: number }) => `- ${String(t?.label || 'target')}: ${mb(Number(t?.sizeBytes || 0))} MB`);
      if (targetLines.length === 0) {
        alert('Tidak ada cache lokal server yang perlu dibersihkan.');
        return;
      }

      const confirmText =
        `Cache lokal server terdeteksi:\n\n${targetLines.join('\n')}\n\n` +
        `Estimasi ruang lega: ${mb(reclaimBytes)} MB\n\n` +
        'Lanjutkan bersihkan cache lokal server?';
      if (!confirm(confirmText)) return;

      const applyRes = await fetch('/api/system/clean-local-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          dryRun: false,
        }),
      });
      const applyData = await applyRes.json();
      if (!applyRes.ok || !applyData?.success) {
        alert(`Gagal clean cache lokal: ${String(applyData?.message || 'unknown error')}`);
        return;
      }

      const removedCount = Number(applyData?.summary?.removedCount || 0);
      const errorCount = Number(applyData?.summary?.errorCount || 0);
      alert(
        `Clean cache lokal selesai.\n\n` +
        `- Target dibersihkan: ${removedCount}\n` +
        `- Error: ${errorCount}`
      );
    } catch {
      alert('Terjadi kesalahan saat membersihkan cache lokal server.');
    } finally {
      setCleaningLocalCache(false);
    }
  }

  // =========================================================================
  // FUNGSI KELOLA & HAPUS SOAL UJIAN (SUPERADMIN & ADMIN UJIAN)
  // =========================================================================
  const loadQuestionsForExam = useCallback(async (exam: ExamMonitor, opts: { silent?: boolean } = {}) => {
    if (!session) return;
    const { silent = false } = opts;
    if (!silent) setLoadingQuestions(true);
    try {
      const res = await fetch(`/api/questions?examID=${encodeURIComponent(exam.exam_id)}&userID=${encodeURIComponent(session.userID)}&token=${encodeURIComponent(session.token)}`);
      const data = await res.json();
      if (!res.ok || !Array.isArray(data)) {
        throw new Error(String(data?.error || data?.message || 'Gagal memuat daftar soal.'));
      }
      setExamQuestions(data as Question[]);
      setSelectedQuestionIds(new Set());
    } catch (err) {
      if (!silent) {
        alert(String((err as Error)?.message || 'Terjadi kesalahan saat memuat soal.'));
      }
      setExamQuestions([]);
    } finally {
      if (!silent) setLoadingQuestions(false);
    }
  }, [session]);

  const openQuestionsModal = useCallback(async (examTarget?: ExamMonitor) => {
    const target = examTarget || selectedExam;
    if (!target) {
      alert('Pilih ujian terlebih dahulu.');
      return;
    }
    setQuestionsExam(target);
    setShowQuestionsModal(true);
    setQuestionSearch('');
    setQuestionTypeFilter('');
    setSelectedQuestionIds(new Set());
    setDeletingQuestionId(null);
    setDeletingBulk(false);
    await loadQuestionsForExam(target);
  }, [selectedExam, loadQuestionsForExam]);

  const handleDeleteSingleQuestion = async (q: Question, idx: number) => {
    if (!session || !questionsExam) return;
    const confirmMsg =
      `Konfirmasi Hapus Soal #${idx + 1} (${q.type}):\n\n` +
      `ID Soal: ${q.question_id}\n` +
      `Bobot: ${q.point || 0} poin\n\n` +
      `PERHATIAN: Soal akan dihapus permanen dari database ujian "${questionsExam.subject}".\n` +
      `Lanjutkan hapus soal ini?`;

    if (!confirm(confirmMsg)) return;

    setDeletingQuestionId(q.question_id);
    try {
      const res = await fetch('/api/questions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          questionId: q.question_id,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setExamQuestions((prev) => prev.filter((item) => item.question_id !== q.question_id));
        setSelectedQuestionIds((prev) => {
          const next = new Set(prev);
          next.delete(q.question_id);
          return next;
        });
        if (selectedExam && selectedExam.exam_id === questionsExam.exam_id) {
          void loadStudents(session, selectedExam, { silent: true });
        }
      } else {
        alert(`Gagal menghapus soal: ${String(data?.message || 'Error tidak diketahui')}`);
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat menghapus soal.');
    } finally {
      setDeletingQuestionId(null);
    }
  };

  const handleDeleteSelectedQuestions = async () => {
    if (!session || !questionsExam || selectedQuestionIds.size === 0) return;
    const count = selectedQuestionIds.size;
    const confirmMsg =
      `PERINGATAN HAPUS MASSAL:\n\n` +
      `Anda akan menghapus ${count} soal terpilih dari ujian "${questionsExam.subject}".\n` +
      `Tindakan ini tidak dapat dibatalkan.\n\n` +
      `Apakah Anda yakin ingin menghapus ${count} soal terpilih?`;

    if (!confirm(confirmMsg)) return;

    setDeletingBulk(true);
    try {
      const res = await fetch('/api/questions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          questionIds: Array.from(selectedQuestionIds),
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        const deletedSet = new Set(selectedQuestionIds);
        setExamQuestions((prev) => prev.filter((item) => !deletedSet.has(item.question_id)));
        setSelectedQuestionIds(new Set());
        alert(`Berhasil menghapus ${count} soal.`);
        if (selectedExam && selectedExam.exam_id === questionsExam.exam_id) {
          void loadStudents(session, selectedExam, { silent: true });
        }
      } else {
        alert(`Gagal menghapus soal: ${String(data?.message || 'Error tidak diketahui')}`);
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat menghapus soal terpilih.');
    } finally {
      setDeletingBulk(false);
    }
  };

  const handleDeleteAllQuestions = async () => {
    if (!session || !questionsExam || examQuestions.length === 0) return;
    const count = examQuestions.length;
    const confirmMsg =
      `⚠️ PERINGATAN KRITIS: HAPUS SEMUA SOAL!\n\n` +
      `Anda akan menghapus SELURUH (${count}) soal pada ujian:\n` +
      `"${questionsExam.subject}" (Kelas ${questionsExam.kelas})\n\n` +
      `Ketik "HAPUS SEMUA" untuk mengonfirmasi tindakan ini:`;

    const userInput = prompt(confirmMsg);
    if (!userInput || userInput.trim().toUpperCase() !== 'HAPUS SEMUA') {
      if (userInput !== null) {
        alert('Konfirmasi dibatalkan: teks konfirmasi tidak sesuai.');
      }
      return;
    }

    setDeletingBulk(true);
    try {
      const res = await fetch('/api/questions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          examId: questionsExam.exam_id,
          deleteAll: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setExamQuestions([]);
        setSelectedQuestionIds(new Set());
        alert(`Seluruh soal (${count} soal) berhasil dihapus dari ujian.`);
        if (selectedExam && selectedExam.exam_id === questionsExam.exam_id) {
          void loadStudents(session, selectedExam, { silent: true });
        }
      } else {
        alert(`Gagal menghapus semua soal: ${String(data?.message || 'Error tidak diketahui')}`);
      }
    } catch {
      alert('Terjadi kesalahan saat menghapus semua soal.');
    } finally {
      setDeletingBulk(false);
    }
  };

  async function resetStudent(student: StudentStatus) {
    if (!session || !confirm(
      `Reset sesi ujian untuk ${student.nama}?\n\nJawaban yang sudah dikerjakan tetap tersimpan.\nSiswa dapat login ulang untuk melanjutkan dari jawaban terakhir.\n\nLakukan reset?`
    )) return;

    setResetting(student.response_id);
    try {
      const res = await fetch('/api/monitor-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID, token: session.token,
          responseId: student.response_id,
          userId: student.user_id,
          examId: student.exam_id,
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (session && selectedExam) await loadStudents(session, selectedExam);
        if (session) await loadActiveSummary(session, exams, { silent: true });
      } else {
        alert('Gagal reset: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan saat reset.'); }
    setResetting(null);
  }

  async function forceSubmit(student: StudentStatus) {
    if (!session || !confirm(
      `Paksa selesai ujian untuk ${student.nama} (indikasi curang)?\n\n` +
      'Siswa akan otomatis logout ke halaman login.\n' +
      'Login ulang diblokir sampai data rekap ujian siswa dihapus di menu Rekap Nilai.\n\n' +
      'Lanjutkan?'
    )) return;
    setResetting(student.response_id + '-submit');
    try {
      const res = await fetch('/api/monitor-force-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID, token: session.token,
          responseId: student.response_id,
          userId: student.user_id,
          examId: student.exam_id,
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (session && selectedExam) await loadStudents(session, selectedExam);
        if (session) await loadActiveSummary(session, exams, { silent: true });
      } else {
        alert('Gagal: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan.'); }
    setResetting(null);
  }

  async function completeStudent(student: StudentStatus) {
    if (!session || !student.response_id) return;
    if (!confirm(
      `Selesaikan & Nilai ujian untuk ${student.nama}?\n\n` +
      'Status akan diubah menjadi Completed (bukan Curang) dan nilai dihitung otomatis dari jawaban terakhir yang tersimpan.\n\n' +
      'Lanjutkan?'
    )) return;

    setResetting(student.response_id + '-complete');
    try {
      const res = await fetch('/api/monitor-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          examId: student.exam_id,
          responseId: student.response_id,
          userId: student.user_id,
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (session && selectedExam) await loadStudents(session, selectedExam);
        if (session) await loadActiveSummary(session, exams, { silent: true });
        if (data.message) alert(data.message);
      } else {
        alert('Gagal menyelesaikan ujian: ' + String(data.message || 'Error tidak diketahui'));
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat menyelesaikan & menilai ujian.');
    } finally {
      setResetting(null);
    }
  }

  async function completeBulkStudents() {
    if (!session || !selectedExam) return;
    const targets = filteredInProgress;
    if (targets.length === 0) {
      alert('Tidak ada siswa berstatus Sedang Ujian (In Progress) pada daftar ini.');
      return;
    }

    const scopeLabel = filterKelas ? `Kelas ${filterKelas}` : 'Semua Kelas';
    const confirmMsg =
      `Selesaikan & Nilai Massal (${targets.length} Siswa)?\n\n` +
      `Ujian: ${selectedExam.subject}\n` +
      `Cakupan: ${scopeLabel}${normalizedSearch ? ` (filter: "${search.trim()}")` : ''}\n\n` +
      `• Seluruh ${targets.length} siswa berstatus In Progress akan diubah menjadi Completed (bukan Curang).\n` +
      `• Nilai dihitung otomatis dari jawaban terakhir yang tersimpan di server.\n` +
      `• Siswa yang sudah Completed atau Curang tidak terpengaruh.\n\n` +
      `Lanjutkan proses sekarang?`;
    if (!confirm(confirmMsg)) return;

    setCompletingBulk(true);
    try {
      const res = await fetch('/api/monitor-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          examId: selectedExam.exam_id,
          bulk: true,
          responseIds: targets.map((s) => s.response_id),
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (session && selectedExam) await loadStudents(session, selectedExam);
        if (session) await loadActiveSummary(session, exams, { silent: true });
        alert(String(data.message || `Berhasil menyelesaikan ${targets.length} siswa.`));
      } else {
        alert('Gagal menyelesaikan massal: ' + String(data.message || 'Error tidak diketahui'));
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat memproses penyelesaian massal.');
    } finally {
      setCompletingBulk(false);
    }
  }

  const kelasOptions = useMemo(() => {
    const set = new Set(students.map((s) => s.kelas).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
  }, [students]);

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    return students
      .filter((s) => {
        const matchSearch = !normalizedSearch ||
          s.nama.toLowerCase().includes(normalizedSearch) ||
          s.user_id.toLowerCase().includes(normalizedSearch) ||
          s.kelas.toLowerCase().includes(normalizedSearch);
        const matchStatus = !filterStatus || s.status === filterStatus;
        const matchKelas = !filterKelas || s.kelas === filterKelas;
        return matchSearch && matchStatus && matchKelas;
      })
      .sort((a, b) => {
        const namaCmp = String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
        if (namaCmp !== 0) return namaCmp;
        return String(a.user_id || '').localeCompare(String(b.user_id || ''), 'id', { sensitivity: 'base' });
      });
  }, [students, normalizedSearch, filterStatus, filterKelas]);

  const filteredInProgress = useMemo(
    () => filtered.filter((s) => s.status === 'In Progress' && Boolean(s.response_id)),
    [filtered]
  );

  const selectableStudents = useMemo(
    () => filtered.filter((s) => Boolean(s.response_id) && (s.status === 'In Progress' || s.status === 'Curang')),
    [filtered]
  );

  const selectedVisibleStudents = useMemo(
    () => selectableStudents.filter((s) => selectedStudentResponseIds.has(s.response_id)),
    [selectableStudents, selectedStudentResponseIds]
  );

  const selectedInProgressStudents = useMemo(
    () => selectedVisibleStudents.filter((s) => s.status === 'In Progress'),
    [selectedVisibleStudents]
  );

  const isAllStudentsSelected =
    selectableStudents.length > 0 &&
    selectedVisibleStudents.length === selectableStudents.length;

  const toggleSelectAllStudents = () => {
    setSelectedStudentResponseIds((prev) => {
      const next = new Set(prev);
      if (isAllStudentsSelected) {
        for (const s of selectableStudents) next.delete(s.response_id);
      } else {
        for (const s of selectableStudents) next.add(s.response_id);
      }
      return next;
    });
  };

  const toggleSelectSingleStudent = (responseId: string) => {
    setSelectedStudentResponseIds((prev) => {
      const next = new Set(prev);
      if (next.has(responseId)) next.delete(responseId);
      else next.add(responseId);
      return next;
    });
  };

  async function runBulkStudentAction(action: 'reset' | 'complete' | 'force-submit') {
    if (!session || !selectedExam || bulkStudentAction || completingBulk || Boolean(resetting)) return;
    const targets = action === 'reset' ? selectedVisibleStudents : selectedInProgressStudents;
    if (targets.length === 0) return;

    const actionConfig = {
      reset: {
        endpoint: '/api/monitor-reset',
        title: `Reset ${targets.length} Sesi Siswa Terpilih?`,
        detail: 'Jawaban yang sudah diisi tetap tersimpan dan siswa dapat login ulang untuk melanjutkan ujian.',
      },
      complete: {
        endpoint: '/api/monitor-complete',
        title: `Selesaikan & Nilai ${targets.length} Siswa Terpilih (Completed)?`,
        detail: 'Status siswa In Progress diubah menjadi Completed dan nilai dihitung otomatis dari jawaban terakhir.',
      },
      'force-submit': {
        endpoint: '/api/monitor-force-submit',
        title: `Paksa Selesai ${targets.length} Siswa Terpilih (Curang)?`,
        detail: 'Siswa akan logout otomatis, nilai dihitung dari jawaban terakhir, dan login ulang diblokir sampai data rekap dihapus.',
      },
    }[action];

    if (!confirm(`${actionConfig.title}\n\nUjian: ${selectedExam.subject}\n\n${actionConfig.detail}\n\nLanjutkan?`)) {
      return;
    }

    setBulkStudentAction(action);
    try {
      const res = await fetch(actionConfig.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          examId: selectedExam.exam_id,
          bulk: true,
          responseIds: targets.map((s) => s.response_id),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setSelectedStudentResponseIds(new Set());
        if (session && selectedExam) await loadStudents(session, selectedExam);
        if (session) await loadActiveSummary(session, exams, { silent: true });
        if (data.message) alert(String(data.message));
      } else {
        alert('Gagal memproses aksi massal: ' + String(data.message || 'Error tidak diketahui'));
      }
    } catch {
      alert('Terjadi kesalahan koneksi saat memproses aksi massal siswa.');
    } finally {
      setBulkStudentAction(null);
    }
  }

  const stats = useMemo(() => ({
    total: students.length,
    inProgress: students.filter((s) => s.status === 'In Progress').length,
    completed: students.filter((s) => s.status === 'Completed').length,
    curang: students.filter((s) => s.status === 'Curang').length,
    belumMulai: students.filter((s) => s.status === 'Belum Mulai').length,
  }), [students]);

  const normalizedAuditSearch = auditSearch.trim().toLowerCase();
  const filteredAuditItems = useMemo(() => {
    return auditItems
      .filter((item) => {
        if (!normalizedAuditSearch) return true;
        return (
          item.nama.toLowerCase().includes(normalizedAuditSearch) ||
          item.user_id.toLowerCase().includes(normalizedAuditSearch) ||
          item.kelas.toLowerCase().includes(normalizedAuditSearch)
        );
      })
      .sort((a, b) => {
        const namaCmp = String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
        if (namaCmp !== 0) return namaCmp;
        return String(a.user_id || '').localeCompare(String(b.user_id || ''), 'id', { sensitivity: 'base' });
      });
  }, [auditItems, normalizedAuditSearch]);

  const normalizedQuestionSearch = questionSearch.trim().toLowerCase();
  const filteredExamQuestions = useMemo(() => {
    return examQuestions.filter((q) => {
      const matchType = !questionTypeFilter || q.type === questionTypeFilter;
      if (!matchType) return false;
      if (!normalizedQuestionSearch) return true;
      const contentText = String(q.content || '').toLowerCase();
      const qidText = String(q.question_id || '').toLowerCase();
      return contentText.includes(normalizedQuestionSearch) || qidText.includes(normalizedQuestionSearch);
    });
  }, [examQuestions, questionTypeFilter, normalizedQuestionSearch]);

  const isAllQuestionsSelected =
    filteredExamQuestions.length > 0 &&
    filteredExamQuestions.every((q) => selectedQuestionIds.has(q.question_id));

  const toggleSelectAllQuestions = () => {
    if (isAllQuestionsSelected) {
      setSelectedQuestionIds(new Set());
    } else {
      setSelectedQuestionIds(new Set(filteredExamQuestions.map((q) => q.question_id)));
    }
  };

  const toggleSelectSingleQuestion = (questionId: string) => {
    setSelectedQuestionIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  if (!canMonitorAdminAccess) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-lock text-5xl mb-3 block" />
          Halaman ini hanya untuk Admin dan Kepala Sekolah.
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
      {/* Header Compact 1-Baris */}
      <div className="flex-shrink-0 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-satellite-dish text-blue-500 text-base sm:text-lg" /> Monitor Ujian
          </h1>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              onClick={() => setMonitorMode('single')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                monitorMode === 'single'
                  ? 'bg-blue-500 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}>
              Per Ujian
            </button>
            <button
              onClick={() => {
                setMonitorMode('all-active');
                if (session) void loadActiveSummary(session, exams);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                monitorMode === 'all-active'
                  ? 'bg-blue-500 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}>
              Semua Aktif
            </button>
          </div>
          {(monitorMode === 'all-active' ? lastSummaryRefresh : lastRefresh) && (
            <span className="text-[11px] text-slate-400">
              Update: {(monitorMode === 'all-active' ? lastSummaryRefresh : lastRefresh)?.toLocaleTimeString('id-ID')}
            </span>
          )}
        </div>

        {canMonitorAdminAccess && (
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Auto-Refresh Control */}
            <div className="h-8 flex items-center gap-1 px-2.5 rounded-lg border border-slate-200 bg-white">
              <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                <span className={`w-2 h-2 rounded-full ${autoRefreshSec > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
                Auto:
              </span>
              <select
                value={autoRefreshSec}
                onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
                className="text-xs font-bold text-slate-700 bg-transparent border-0 focus:ring-0 py-0 px-1 cursor-pointer"
              >
                <option value={0}>Mati</option>
                <option value={10}>10 dtk</option>
                <option value={15}>15 dtk</option>
                <option value={30}>30 dtk</option>
              </select>
              {autoRefreshSec > 0 && (
                <span className="text-[11px] font-mono font-bold text-emerald-600 bg-emerald-50 px-1 py-0.5 rounded">
                  {countdown}s
                </span>
              )}
            </div>

            <button
              onClick={() => {
                if (!session) return;
                if (monitorMode === 'all-active') {
                  void loadActiveSummary(session, exams);
                  return;
                }
                if (selectedExam) void loadStudents(session, selectedExam);
              }}
              disabled={
                monitorMode === 'all-active'
                  ? loadingActiveSummary
                  : (!selectedExam || loadingStudents)
              }
              className="h-8 flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-all">
              <i className={`fas fa-sync ${(monitorMode === 'all-active' ? loadingActiveSummary : loadingStudents) ? 'fa-spin' : ''}`} /> Refresh
            </button>

            {monitorMode === 'single' && (
              <button
                onClick={() => setShowExamSelector((prev) => !prev)}
                className="h-8 flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold border border-violet-200 text-violet-700 bg-violet-50 hover:bg-violet-100 transition-all">
                <i className={`fas ${showExamSelector ? 'fa-angle-double-left' : 'fa-angle-double-right'}`} />
                <span>{showExamSelector ? 'Tutup Daftar' : 'Pilih Ujian'}</span>
              </button>
            )}

            {selectedExam && monitorMode === 'single' && (
              <button
                onClick={() => { void openAuditModal(); }}
                className="h-8 flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-all">
                <i className="fas fa-random" /> Audit
              </button>
            )}

            {selectedExam && monitorMode === 'single' && (
              <button
                onClick={() => { void openQuestionsModal(); }}
                className="h-8 flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-all"
                title="Kelola & Hapus Soal Ujian">
                <i className="fas fa-trash-alt" /> Soal
              </button>
            )}

            {/* Dropdown Utilitas Sistem agar header tetap ringkas */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowUtilityMenu((v) => !v)}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-all"
                title="Utilitas pembersihan log & cache server"
              >
                <i className="fas fa-sliders-h text-[11px]" />
                <span>Utilitas</span>
                <i className={`fas fa-chevron-${showUtilityMenu ? 'up' : 'down'} text-[10px]`} />
              </button>
              {showUtilityMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowUtilityMenu(false)} />
                  <div className="absolute right-0 mt-1 w-52 bg-white border border-slate-200 rounded-xl shadow-xl p-1.5 z-40 space-y-1">
                    <button
                      onClick={() => { setShowUtilityMenu(false); void cleanupLegacyLogs(); }}
                      disabled={cleaningLegacyLogs}
                      className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-60"
                    >
                      <i className={`fas ${cleaningLegacyLogs ? 'fa-circle-notch fa-spin' : 'fa-broom'} w-4 text-center`} />
                      <span>Cleanup Log Lama</span>
                    </button>
                    <button
                      onClick={() => { setShowUtilityMenu(false); void pruneExpiredLogs(); }}
                      disabled={pruningExpiredLogs}
                      className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                    >
                      <i className={`fas ${pruningExpiredLogs ? 'fa-circle-notch fa-spin' : 'fa-trash'} w-4 text-center`} />
                      <span>Prune Log Kadaluarsa</span>
                    </button>
                    <button
                      onClick={() => { setShowUtilityMenu(false); void cleanServerLocalCache(); }}
                      disabled={cleaningLocalCache}
                      className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-cyan-700 hover:bg-cyan-50 disabled:opacity-60"
                    >
                      <i className={`fas ${cleaningLocalCache ? 'fa-circle-notch fa-spin' : 'fa-database'} w-4 text-center`} />
                      <span>Clean Cache Lokal</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <div className={`flex-1 min-h-0 grid grid-cols-1 gap-2.5 sm:gap-3 ${showExamSelector ? 'lg:grid-cols-3' : 'lg:grid-cols-1'}`}>
        {showExamSelector && (
          <div className="dash-card dash-card-table flex-1 min-h-0 flex flex-col max-h-[260px] lg:max-h-none">
            <div className="flex-shrink-0 px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2 bg-white/95 z-10">
              <h2 className="font-bold text-slate-700 font-heading flex items-center gap-1.5 text-xs sm:text-sm">
                <i className="fas fa-list text-purple-500" /> Pilih Ujian ({exams.length})
              </h2>
              <button
                onClick={() => setShowExamSelector(false)}
                className="hidden lg:inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-100 text-[11px] font-semibold transition-all">
                <i className="fas fa-angle-double-left" />
                Tutup
              </button>
            </div>
            {loadingExams ? (
              <div className="p-6 text-center text-slate-400 flex-1 min-h-0 flex items-center justify-center">
                <i className="fas fa-circle-notch fa-spin text-2xl" />
              </div>
            ) : exams.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm flex-1 min-h-0 flex items-center justify-center">Tidak ada ujian tersedia</div>
            ) : (
              <div className="divide-y divide-slate-100 flex-1 min-h-0 overflow-y-auto">
                {exams.map(exam => {
                  const isSelected = selectedExam?.exam_id === exam.exam_id;
                  const statusColor = {
                    'Aktif':     'bg-green-100 text-green-700',
                    'aktif':     'bg-green-100 text-green-700',
                    'Non-Aktif': 'bg-slate-100 text-slate-500',
                    'Completed': 'bg-blue-100 text-blue-700',
                  }[exam.status] || 'bg-slate-100 text-slate-500';

                  return (
                    <button key={exam.exam_id} onClick={() => selectExam(exam)}
                      className={`w-full text-left px-3 py-2 hover:bg-slate-50 transition-all
                        ${isSelected ? 'bg-blue-50 border-l-4 border-blue-500' : ''}`}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-xs sm:text-sm text-slate-800 truncate">{exam.subject}</p>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold flex-shrink-0 ${statusColor}`}>
                          {exam.status}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5 text-[11px] text-slate-500">
                        <span className="truncate">Kls {exam.kelas} • {exam.duration}m</span>
                        <span className="font-mono font-semibold text-slate-600 flex-shrink-0">
                          PIN: {exam.dynamic_pin || '------'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5 text-[10px] text-slate-400">
                        <span className={`px-1.5 py-0.5 rounded font-semibold ${
                          exam.dynamic_pin_phase === 'initial'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}>
                          {exam.dynamic_pin_phase === 'initial' ? 'PIN Awal' : 'PIN Dinamis'}
                          {exam.dynamic_pin_expires_at && ` (${new Date(exam.dynamic_pin_expires_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })})`}
                        </span>
                        <span>{new Date(exam.start_date).toLocaleDateString('id-ID', {day:'2-digit',month:'short'})}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Kanan: Monitor Siswa */}
        <div className={`${showExamSelector ? 'lg:col-span-2' : 'lg:col-span-1'} flex-1 min-h-0 flex flex-col space-y-2`}>
          {monitorMode === 'all-active' ? (
            <>
              <div className="flex-shrink-0 grid grid-cols-2 xl:grid-cols-4 gap-2">
                {[
                  { label: 'Ujian Aktif', val: activeSummaryTotals?.total_exams || 0, color: 'bg-slate-50 border-slate-200', text: 'text-slate-700', icon: 'fa-layer-group' },
                  { label: 'Total Peserta', val: activeSummaryTotals?.total_students || 0, color: 'bg-blue-50 border-blue-200', text: 'text-blue-700', icon: 'fa-users' },
                  { label: 'Sedang Ujian', val: activeSummaryTotals?.in_progress || 0, color: 'bg-emerald-50 border-emerald-200', text: 'text-emerald-700', icon: 'fa-clock' },
                  { label: 'Curang', val: activeSummaryTotals?.curang || 0, color: 'bg-red-50 border-red-200', text: 'text-red-700', icon: 'fa-exclamation-triangle' },
                ].map((item) => (
                  <div key={item.label} className={`dash-card px-3 py-2 border ${item.color} flex flex-row items-center justify-between`}>
                    <div className={`text-xs font-semibold flex items-center gap-1.5 ${item.text}`}>
                      <i className={`fas ${item.icon}`} /> {item.label}
                    </div>
                    <div className={`text-base font-bold font-heading ${item.text}`}>{item.val}</div>
                  </div>
                ))}
              </div>

              <div className="dash-card dash-card-table flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-800 text-xs sm:text-sm flex items-center gap-2">
                    <i className="fas fa-stream text-blue-500" />
                    Ringkasan Paralel Semua Ujian Aktif
                  </h3>
                </div>

                {loadingActiveSummary && activeExamSummary.length === 0 ? (
                  <div className="p-8 text-center text-slate-400">
                    <i className="fas fa-circle-notch fa-spin text-2xl" />
                  </div>
                ) : activeExamSummary.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-sm">
                    Belum ada ujian aktif saat ini.
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto">
                    <div className="md:hidden p-3 space-y-3">
                      {activeExamSummary.map((item) => (
                        <div key={item.exam_id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-slate-800 truncate">{item.subject}</p>
                              <p className="text-xs text-slate-500 truncate">Kelas {item.kelas}</p>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {new Date(item.start_date).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                {' - '}
                                {new Date(item.end_date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => {
                                  const found = exams.find((exam) => exam.exam_id === item.exam_id);
                                  if (!found) return;
                                  void openQuestionsModal(found);
                                }}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-all"
                                title="Kelola & Hapus Soal">
                                <i className="fas fa-trash-alt mr-1" /> Soal
                              </button>
                              <button
                                onClick={() => {
                                  const found = exams.find((exam) => exam.exam_id === item.exam_id);
                                  if (!found) return;
                                  setMonitorMode('single');
                                  void selectExam(found);
                                }}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-all">
                                Detail
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="rounded-lg bg-slate-50 p-2">
                              <p className="text-slate-400">Total</p>
                              <p className="font-bold text-slate-700">{item.total_students}</p>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-2">
                              <p className="text-slate-400">Sedang Ujian</p>
                              <p className="font-bold text-blue-700">{item.in_progress}</p>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-2">
                              <p className="text-slate-400">Selesai</p>
                              <p className="font-bold text-green-700">{item.completed}</p>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-2">
                              <p className="text-slate-400">Curang</p>
                              <p className="font-bold text-red-700">{item.curang}</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="hidden md:block overflow-x-auto">
                      <table className={`table-modern ${showExamSelector ? 'min-w-[980px]' : 'min-w-[920px]'}`}>
                        <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                          <tr>
                            <th>Ujian</th>
                            <th>Kelas</th>
                            <th>Waktu</th>
                            <th>Total</th>
                            <th>Sedang Ujian</th>
                            <th>Selesai</th>
                            <th>Curang</th>
                            <th>Belum Mulai</th>
                            <th>Aksi</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeExamSummary.map((item) => (
                            <tr key={item.exam_id}>
                              <td>
                                <p className="font-semibold text-sm text-slate-800">{item.subject}</p>
                                <p className="text-xs text-slate-400 font-mono">{item.exam_id}</p>
                              </td>
                              <td className="text-sm text-slate-600">{item.kelas}</td>
                              <td className="text-xs text-slate-500">
                                {new Date(item.start_date).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                <br />
                                {new Date(item.end_date).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                              </td>
                              <td><span className="text-xs font-semibold text-slate-700">{item.total_students}</span></td>
                              <td><span className="text-xs font-semibold text-blue-700">{item.in_progress}</span></td>
                              <td><span className="text-xs font-semibold text-green-700">{item.completed}</span></td>
                              <td><span className="text-xs font-semibold text-red-700">{item.curang}</span></td>
                              <td><span className="text-xs font-semibold text-slate-600">{item.belum_mulai}</span></td>
                              <td>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    onClick={() => {
                                      const found = exams.find((exam) => exam.exam_id === item.exam_id);
                                      if (!found) return;
                                      setMonitorMode('single');
                                      void selectExam(found);
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-all">
                                    Pantau Detail
                                  </button>
                                  <button
                                    onClick={() => {
                                      const found = exams.find((exam) => exam.exam_id === item.exam_id);
                                      if (!found) return;
                                      void openQuestionsModal(found);
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-all"
                                    title="Hapus Soal Ujian">
                                    <i className="fas fa-trash-alt mr-1" /> Hapus Soal
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : !selectedExam ? (
            <div className="dash-card p-12 text-center text-slate-400 flex-1 min-h-0 flex flex-col items-center justify-center">
              <i className="fas fa-satellite-dish text-5xl mb-3 block opacity-30" />
              <p className="font-medium">Pilih ujian untuk mulai memantau</p>
            </div>
          ) : (
            <>
              {/* Header Bagian Kanan: Terkunci di atas (Tidak ikut terscroll) */}
              <div className="flex-shrink-0 space-y-2">
                {/* Card Gabungan Info Ujian & Stats (Minimalis seukuran teks, hemat ruang) */}
                <div className="dash-card px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                  {/* Info Ujian */}
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <div className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                      <i className="fas fa-book-open text-indigo-600 text-xs" />
                      <span className="truncate">{selectedExam.subject}</span>
                    </div>
                    <span className="text-xs text-slate-500 font-medium bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                      Kelas {selectedExam.kelas} • {selectedExam.duration} mnt
                    </span>
                    <button
                      onClick={() => { void openQuestionsModal(); }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-all shadow-2xs"
                      title="Kelola & Hapus Soal Ujian">
                      <i className="fas fa-trash-alt text-[11px]" />
                      <span>Hapus Soal</span>
                    </button>
                    {stats.inProgress > 0 && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full font-semibold border border-blue-200">
                        <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-pulse" />
                        {stats.inProgress} sedang ujian
                      </span>
                    )}
                  </div>

                  {/* 4 Card Stats Ringkas seukuran teks */}
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap text-xs">
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-semibold shadow-2xs" title="Total Siswa Terdata">
                      <i className="fas fa-users text-slate-400 text-[11px]" />
                      <span className="text-slate-500 font-normal">Total:</span>
                      <span className="font-bold text-slate-800">{stats.total}</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 font-semibold shadow-2xs" title="Sedang Mengerjakan Ujian">
                      <i className="fas fa-clock text-blue-500 text-[11px]" />
                      <span className="text-blue-600 font-normal">Sedang:</span>
                      <span className="font-bold text-blue-800">{stats.inProgress}</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold shadow-2xs" title="Selesai Ujian">
                      <i className="fas fa-check-circle text-emerald-500 text-[11px]" />
                      <span className="text-emerald-600 font-normal">Selesai:</span>
                      <span className="font-bold text-emerald-800">{stats.completed}</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold shadow-2xs" title="Terdeteksi Pelanggaran / Curang">
                      <i className="fas fa-exclamation-triangle text-rose-500 text-[11px]" />
                      <span className="text-rose-600 font-normal">Curang:</span>
                      <span className="font-bold text-rose-800">{stats.curang}</span>
                    </div>
                  </div>
                </div>

                {/* Filter, Pencarian, & Aksi (Terkunci bersama di atas) */}
                <div className="dash-card px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
                  <div className="relative flex-1 min-w-[180px]">
                    <input
                      type="text"
                      placeholder="Cari nama / NIS / kelas..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="h-8 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs"
                    />
                    <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
                  </div>
                  <select
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value)}
                    className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer w-full sm:w-36"
                  >
                    <option value="">Semua Status</option>
                    <option value="In Progress">Sedang Ujian</option>
                    <option value="Completed">Selesai</option>
                    <option value="Curang">Curang</option>
                    <option value="Belum Mulai">Belum Mulai</option>
                  </select>
                  {kelasOptions.length > 0 && (
                    <select
                      value={filterKelas}
                      onChange={(e) => setFilterKelas(e.target.value)}
                      className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer w-full sm:w-32"
                    >
                      <option value="">Semua Kelas</option>
                      {kelasOptions.map((k) => (
                        <option key={k} value={k}>
                          Kelas {k}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    onClick={exportToCSV}
                    disabled={filtered.length === 0}
                    className="h-8 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 rounded-lg border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold transition-all shadow-2xs disabled:opacity-50"
                    title="Unduh rekap data monitor live ke Excel / CSV"
                  >
                    <i className="fas fa-file-excel text-xs" />
                    <span>Ekspor CSV ({filtered.length})</span>
                  </button>
                  {filteredInProgress.length > 0 && (
                    <button
                      type="button"
                      onClick={() => { void completeBulkStudents(); }}
                      disabled={Boolean(resetting) || completingBulk}
                      className="h-8 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-all shadow-sm disabled:opacity-60 cursor-pointer"
                      title="Selesaikan & nilai otomatis seluruh siswa In Progress pada daftar ini menjadi Completed (bukan Curang)"
                    >
                      <i className={`fas ${completingBulk ? 'fa-circle-notch fa-spin' : 'fa-check-double'} text-xs`} />
                      <span>
                        {completingBulk
                          ? 'Memproses...'
                          : `Selesaikan & Nilai (${filteredInProgress.length})`}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Tabel Siswa: Hanya area ini yang terscroll saat mengecek proses ujian siswa */}
              <div className="dash-card dash-card-table flex-1 min-h-0 flex flex-col overflow-hidden">
                {selectedVisibleStudents.length > 0 && (
                  <div className="flex-shrink-0 px-3 py-2 border-b border-indigo-200 bg-indigo-50/90 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-indigo-600 text-white font-bold text-[11px]">
                        {selectedVisibleStudents.length} siswa dipilih
                      </span>
                      <span className="text-[11px] text-indigo-800 hidden sm:inline">
                        ({selectedInProgressStudents.length} Sedang Ujian)
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedStudentResponseIds(new Set())}
                        disabled={Boolean(bulkStudentAction)}
                        className="h-7 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50 disabled:opacity-50"
                      >
                        Batal Pilih
                      </button>
                      <button
                        type="button"
                        onClick={() => { void runBulkStudentAction('reset'); }}
                        disabled={Boolean(bulkStudentAction) || completingBulk || selectedVisibleStudents.length === 0}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold transition-all disabled:opacity-50"
                      >
                        <i className={`fas ${bulkStudentAction === 'reset' ? 'fa-circle-notch fa-spin' : 'fa-redo'}`} />
                        Reset ({selectedVisibleStudents.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => { void runBulkStudentAction('complete'); }}
                        disabled={Boolean(bulkStudentAction) || completingBulk || selectedInProgressStudents.length === 0}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-all disabled:opacity-50"
                      >
                        <i className={`fas ${bulkStudentAction === 'complete' ? 'fa-circle-notch fa-spin' : 'fa-check-circle'}`} />
                        Selesai &amp; Nilai ({selectedInProgressStudents.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => { void runBulkStudentAction('force-submit'); }}
                        disabled={Boolean(bulkStudentAction) || completingBulk || selectedInProgressStudents.length === 0}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold transition-all disabled:opacity-50"
                      >
                        <i className={`fas ${bulkStudentAction === 'force-submit' ? 'fa-circle-notch fa-spin' : 'fa-stop-circle'}`} />
                        Paksa Selesai ({selectedInProgressStudents.length})
                      </button>
                    </div>
                  </div>
                )}
                {loadingStudents && students.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 flex-1 flex items-center justify-center">
                    <i className="fas fa-circle-notch fa-spin text-2xl" />
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-sm flex-1 flex items-center justify-center">
                    {students.length === 0 ? 'Belum ada siswa yang masuk ujian' : 'Tidak ada siswa yang sesuai filter'}
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto">
                    <div className="md:hidden p-3 space-y-3">
                      {selectableStudents.length > 0 && (
                        <label className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={isAllStudentsSelected}
                              disabled={Boolean(bulkStudentAction)}
                              onChange={toggleSelectAllStudents}
                              className="w-4 h-4 rounded border-slate-300 text-indigo-600 accent-indigo-600"
                            />
                            Pilih Semua Siswa Aktif ({selectableStudents.length})
                          </span>
                          {selectedVisibleStudents.length > 0 && (
                            <span className="text-indigo-600 font-bold">{selectedVisibleStudents.length} dipilih</span>
                          )}
                        </label>
                      )}
                      {filtered.map((student) => {
                        const cfg = STATUS_CONFIG[student.status] || STATUS_CONFIG['Belum Mulai'];
                        const pct = student.total_questions
                          ? Math.round(((student.answers_count || 0) / student.total_questions) * 100)
                          : 0;
                        const isResetting =
                          completingBulk ||
                          Boolean(bulkStudentAction) ||
                          resetting === student.response_id ||
                          resetting === student.response_id + '-submit' ||
                          resetting === student.response_id + '-complete';
                        const hasViolation = (student.violation_count || 0) > 0;
                        const isViolatingActive = hasViolation && student.status === 'In Progress';
                        const canSelectStudent = Boolean(student.response_id) && (student.status === 'In Progress' || student.status === 'Curang');
                        const isChecked = canSelectStudent && selectedStudentResponseIds.has(student.response_id);

                        return (
                          <div
                            key={student.response_id || student.user_id}
                            className={`rounded-xl border ${
                              isChecked
                                ? 'border-indigo-400 bg-indigo-50/40 ring-1 ring-indigo-300'
                                : isViolatingActive
                                  ? 'border-red-400 bg-red-50/40 ring-1 ring-red-300'
                                  : 'border-slate-200 bg-white'
                            } p-3 space-y-2.5 transition-all`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <input
                                  type="checkbox"
                                  aria-label={`Pilih ${student.nama}`}
                                  checked={isChecked}
                                  disabled={!canSelectStudent || Boolean(bulkStudentAction)}
                                  onChange={() => toggleSelectSingleStudent(student.response_id)}
                                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 accent-indigo-600 disabled:opacity-30"
                                />
                                <div className="min-w-0">
                                  <p className="font-semibold text-sm text-slate-800 truncate">{student.nama}</p>
                                  <p className="text-xs text-slate-400 font-mono truncate">{student.user_id}</p>
                                </div>
                              </div>
                              <div className="flex flex-col items-end gap-1">
                                <span className={`text-xs px-2 py-1 rounded-full font-semibold border ${cfg.color}`}>
                                  <i className={`fas ${cfg.icon} mr-1`} />
                                  {cfg.label}
                                </span>
                                {isViolatingActive && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-red-100 text-red-700 border border-red-300 animate-pulse">
                                    <i className="fas fa-exclamation-triangle mr-1" />
                                    {student.violation_count}x Curang
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="text-xs text-slate-600">
                              Kelas <span className="font-semibold">{student.kelas}</span>
                            </div>

                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div className="rounded-lg bg-slate-50 p-2">
                                <p className="text-slate-400">Progress</p>
                                {student.status === 'In Progress' && student.total_questions ? (
                                  <div className="mt-1.5 space-y-1.5">
                                    <div className="bg-slate-100 rounded-full h-1.5 w-full">
                                      <div
                                        className="bg-blue-500 h-1.5 rounded-full transition-all"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                    <p className="text-slate-500">
                                      {student.answers_count}/{student.total_questions}
                                    </p>
                                  </div>
                                ) : student.status === 'Completed' ? (
                                  <p className="mt-1 text-green-600 font-semibold">{student.score} poin</p>
                                ) : (
                                  <p className="mt-1 text-slate-300">-</p>
                                )}
                              </div>
                              <div className="rounded-lg bg-slate-50 p-2">
                                <p className="text-slate-400">Mulai</p>
                                <p className="mt-1 text-slate-600">
                                  {student.start_time
                                    ? new Date(student.start_time).toLocaleTimeString('id-ID', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })
                                    : '-'}
                                </p>
                                <p className="text-slate-400">Pelanggaran</p>
                                {(student.violation_count || 0) > 0 ? (
                                  <p className="text-red-600 font-bold">
                                    {student.violation_count}x
                                  </p>
                                ) : (
                                  <p className="text-slate-300">0</p>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-col sm:flex-row gap-2">
                              {student.status === 'In Progress' && (
                                <button
                                  type="button"
                                  onClick={() => { void completeStudent(student); }}
                                  disabled={!!isResetting}
                                  title="Selesaikan sesi secara sah (Completed) dan hitung nilai dari jawaban terakhir"
                                  className="w-full flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer"
                                >
                                  {resetting === student.response_id + '-complete' ? (
                                    <i className="fas fa-circle-notch fa-spin" />
                                  ) : (
                                    <i className="fas fa-check-circle" />
                                  )}
                                  Selesai &amp; Nilai
                                </button>
                              )}
                              {(student.status === 'In Progress' || student.status === 'Curang') && (
                                <button
                                  onClick={() => resetStudent(student)}
                                  disabled={!!isResetting}
                                  title="Reset ujian siswa (hapus jawaban, siswa bisa masuk kembali)"
                                  className="w-full flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 border border-amber-200 text-xs font-semibold transition-all disabled:opacity-50"
                                >
                                  {isResetting && resetting === student.response_id ? (
                                    <i className="fas fa-circle-notch fa-spin" />
                                  ) : (
                                    <i className="fas fa-redo" />
                                  )}
                                  Reset
                                </button>
                              )}
                              {student.status === 'In Progress' && (
                                <button
                                  onClick={() => forceSubmit(student)}
                                  disabled={!!isResetting}
                                  title="Paksa selesai (Curang), logout siswa, blok login ulang sampai rekap dihapus"
                                  className="w-full flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 text-xs font-semibold transition-all disabled:opacity-50"
                                >
                                  {isResetting && resetting === student.response_id + '-submit' ? (
                                    <i className="fas fa-circle-notch fa-spin" />
                                  ) : (
                                    <i className="fas fa-stop-circle" />
                                  )}
                                  Paksa Selesai
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="hidden md:block overflow-x-auto">
                      <table className={`table-modern ${showExamSelector ? 'min-w-[1020px]' : 'min-w-[900px]'}`}>
                        <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                          <tr>
                            <th className="w-10 text-center">
                              <input
                                type="checkbox"
                                aria-label="Pilih semua siswa aktif"
                                checked={isAllStudentsSelected}
                                disabled={selectableStudents.length === 0 || Boolean(bulkStudentAction)}
                                onChange={toggleSelectAllStudents}
                                className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 accent-indigo-600 cursor-pointer disabled:opacity-35"
                              />
                            </th>
                            <th>Siswa</th>
                            <th>Kelas</th>
                            <th>Status</th>
                            <th>Progress</th>
                            <th>Mulai</th>
                            <th>Pelanggaran</th>
                            <th>Aksi</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.map((student) => {
                            const cfg = STATUS_CONFIG[student.status] || STATUS_CONFIG['Belum Mulai'];
                            const pct = student.total_questions
                              ? Math.round(((student.answers_count || 0) / student.total_questions) * 100)
                              : 0;
                            const isResetting =
                              completingBulk ||
                              Boolean(bulkStudentAction) ||
                              resetting === student.response_id ||
                              resetting === student.response_id + '-submit' ||
                              resetting === student.response_id + '-complete';
                            const hasViolation = (student.violation_count || 0) > 0;
                            const isViolatingActive = hasViolation && student.status === 'In Progress';
                            const canSelectStudent = Boolean(student.response_id) && (student.status === 'In Progress' || student.status === 'Curang');
                            const isChecked = canSelectStudent && selectedStudentResponseIds.has(student.response_id);

                            return (
                              <tr
                                key={student.response_id || student.user_id}
                                className={`transition-all ${
                                  isChecked
                                    ? 'bg-indigo-50/60'
                                    : isViolatingActive
                                      ? 'bg-red-50/60 border-l-4 border-l-red-500'
                                      : ''
                                }`}
                              >
                                <td className="text-center">
                                  <input
                                    type="checkbox"
                                    aria-label={`Pilih ${student.nama}`}
                                    checked={isChecked}
                                    disabled={!canSelectStudent || Boolean(bulkStudentAction)}
                                    onChange={() => toggleSelectSingleStudent(student.response_id)}
                                    className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 accent-indigo-600 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                                  />
                                </td>
                                <td>
                                  <div>
                                    <p className="font-semibold text-sm text-slate-800">{student.nama}</p>
                                    <p className="text-xs text-slate-400 font-mono">{student.user_id}</p>
                                  </div>
                                </td>
                                <td className="text-sm text-slate-600 font-semibold">{student.kelas}</td>
                                <td>
                                  <span className={`text-xs px-2 py-1 rounded-full font-semibold border ${cfg.color}`}>
                                    <i className={`fas ${cfg.icon} mr-1`} />
                                    {cfg.label}
                                  </span>
                                </td>
                                <td>
                                  {student.status === 'In Progress' && student.total_questions ? (
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 bg-slate-100 rounded-full h-1.5 w-20">
                                        <div
                                          className="bg-blue-500 h-1.5 rounded-full transition-all"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                      <span className="text-xs text-slate-500 flex-shrink-0">
                                        {student.answers_count}/{student.total_questions}
                                      </span>
                                    </div>
                                  ) : student.status === 'Completed' ? (
                                    <span className="text-xs font-bold text-green-600">{student.score} poin</span>
                                  ) : (
                                    <span className="text-xs text-slate-300">-</span>
                                  )}
                                </td>
                                <td className="text-xs text-slate-500">
                                  {student.start_time
                                    ? new Date(student.start_time).toLocaleTimeString('id-ID', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })
                                    : '-'}
                                </td>
                                <td>
                                  {(student.violation_count || 0) > 0 ? (
                                    <span
                                      className={`text-xs font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                                        isViolatingActive
                                          ? 'bg-red-100 text-red-700 border border-red-300 animate-pulse'
                                          : 'bg-red-50 text-red-600'
                                      }`}
                                    >
                                      <i className="fas fa-exclamation-triangle" />
                                      {student.violation_count}x
                                    </span>
                                  ) : (
                                    <span className="text-xs text-slate-300">0</span>
                                  )}
                                </td>
                                <td>
                                  <div className="flex items-center gap-1 whitespace-nowrap">
                                    {student.status === 'In Progress' && (
                                      <button
                                        type="button"
                                        onClick={() => { void completeStudent(student); }}
                                        disabled={!!isResetting}
                                        title="Selesaikan sesi secara sah (Completed) dan hitung nilai dari jawaban terakhir"
                                        className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer"
                                      >
                                        {resetting === student.response_id + '-complete' ? (
                                          <i className="fas fa-circle-notch fa-spin" />
                                        ) : (
                                          <i className="fas fa-check-circle" />
                                        )}
                                        Selesai &amp; Nilai
                                      </button>
                                    )}
                                    {(student.status === 'In Progress' || student.status === 'Curang') && (
                                      <button
                                        onClick={() => resetStudent(student)}
                                        disabled={!!isResetting}
                                        title="Reset ujian siswa (hapus jawaban, siswa bisa masuk kembali)"
                                        className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 border border-amber-200 text-xs font-semibold transition-all disabled:opacity-50"
                                      >
                                        {isResetting && resetting === student.response_id ? (
                                          <i className="fas fa-circle-notch fa-spin" />
                                        ) : (
                                          <i className="fas fa-redo" />
                                        )}
                                        Reset
                                      </button>
                                    )}
                                    {student.status === 'In Progress' && (
                                      <button
                                        onClick={() => forceSubmit(student)}
                                        disabled={!!isResetting}
                                        title="Paksa selesai (Curang), logout siswa, blok login ulang sampai rekap dihapus"
                                        className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 text-xs font-semibold transition-all disabled:opacity-50"
                                      >
                                        {isResetting && resetting === student.response_id + '-submit' ? (
                                          <i className="fas fa-circle-notch fa-spin" />
                                        ) : (
                                          <i className="fas fa-stop-circle" />
                                        )}
                                        Paksa Selesai
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {showAuditModal && selectedExam && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-5xl max-h-[94vh] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-800 flex items-center gap-2">
                  <i className="fas fa-random text-indigo-500" />
                  Audit Distribusi Soal
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {selectedExam.subject} - Kelas {selectedExam.kelas}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { void loadAuditDistribution(selectedExam); }}
                  disabled={loadingAudit}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-all disabled:opacity-60">
                  <i className={`fas fa-sync ${loadingAudit ? 'fa-spin' : ''} mr-1`} />
                  Refresh
                </button>
                <button
                  onClick={() => setShowAuditModal(false)}
                  className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 transition-all">
                  <i className="fas fa-times" />
                </button>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Cari nama / user ID / kelas..."
                className="input-modern text-sm w-full sm:flex-1"
              />
              {auditSummary && (
                <div className="flex items-center gap-2 text-[11px] sm:text-xs text-slate-500">
                  <span className="px-2 py-1 rounded-lg bg-slate-100 font-semibold">Total: {auditSummary.total_students}</span>
                  <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold">Ada Audit: {auditSummary.with_audit}</span>
                  <span className="px-2 py-1 rounded-lg bg-amber-50 text-amber-700 font-semibold">Belum: {auditSummary.without_audit}</span>
                </div>
              )}
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto max-h-[72vh]">
              {loadingAudit ? (
                <div className="p-8 text-center text-slate-400">
                  <i className="fas fa-circle-notch fa-spin text-2xl" />
                </div>
              ) : auditError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm p-4">
                  {auditError}
                </div>
              ) : filteredAuditItems.length === 0 ? (
                <div className="text-center text-slate-400 text-sm p-8">
                  Tidak ada data audit distribusi untuk filter saat ini.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredAuditItems.map((item) => {
                    const cfg = STATUS_CONFIG[item.status] || STATUS_CONFIG['Belum Mulai'];
                    const isOpen = expandedAuditUser === item.user_id;
                    const optionOrderText = Object.entries(item.option_order_by_question)
                      .sort((a, b) => a[0].localeCompare(b[0], 'id', { sensitivity: 'base' }))
                      .map(([qid, order]) => `${qid}: [${order.join(',')}]`)
                      .join('\n');

                    return (
                      <div key={item.user_id} className="rounded-xl border border-slate-200 bg-white">
                        <div className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-slate-800 truncate">{item.nama}</p>
                            <p className="text-xs text-slate-400 font-mono truncate">{item.user_id} - {item.kelas}</p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className={`px-2 py-1 rounded-full border font-semibold ${cfg.color}`}>
                              <i className={`fas ${cfg.icon} mr-1`} />
                              {cfg.label}
                            </span>
                            {item.has_audit ? (
                              <span className="px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                                Snapshot tersedia
                              </span>
                            ) : (
                              <span className="px-2 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                                Belum ada snapshot
                              </span>
                            )}
                            {item.has_audit && (
                              <button
                                onClick={() => setExpandedAuditUser(isOpen ? null : item.user_id)}
                                className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200 font-semibold transition-all">
                                <i className={`fas ${isOpen ? 'fa-chevron-up' : 'fa-chevron-down'} mr-1`} />
                                Detail
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="px-3 sm:px-4 pb-3 sm:pb-4 text-xs text-slate-500 grid grid-cols-1 md:grid-cols-4 gap-2">
                          <div className="rounded-lg bg-slate-50 p-2.5">
                            <p className="text-slate-400">Snapshot</p>
                            <p className="font-semibold text-slate-700 mt-0.5">
                              {item.snapshot_time
                                ? new Date(item.snapshot_time).toLocaleString('id-ID')
                                : '-'}
                            </p>
                          </div>
                          <div className="rounded-lg bg-slate-50 p-2.5">
                            <p className="text-slate-400">Mode Acak</p>
                            <p className="font-semibold text-slate-700 mt-0.5">{item.random_mode}</p>
                          </div>
                          <div className="rounded-lg bg-slate-50 p-2.5">
                            <p className="text-slate-400">Jumlah Soal</p>
                            <p className="font-semibold text-slate-700 mt-0.5">{item.total_questions || 0}</p>
                          </div>
                          <div className="rounded-lg bg-slate-50 p-2.5">
                            <p className="text-slate-400">Opsi Diacak</p>
                            <p className="font-semibold text-slate-700 mt-0.5">{item.option_order_count} soal</p>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="border-t border-slate-100 p-3 sm:p-4 space-y-2.5">
                            <div>
                              <p className="text-xs font-semibold text-slate-600 mb-1">Urutan Soal (question_id)</p>
                              <pre className="text-[11px] sm:text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 whitespace-pre-wrap break-all">
                                {item.question_order.length > 0 ? item.question_order.join(' | ') : '-'}
                              </pre>
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-slate-600 mb-1">Urutan Opsi per Soal (index asli)</p>
                              <pre className="text-[11px] sm:text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 whitespace-pre-wrap break-all">
                                {optionOrderText || '-'}
                              </pre>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL KELOLA & HAPUS SOAL UJIAN (SUPERADMIN & ADMIN UJIAN) */}
      {/* ========================================================================= */}
      {showQuestionsModal && questionsExam && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-5xl my-auto max-h-[92vh] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col">
            {/* Header Modal */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/80">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-bold text-slate-800 flex items-center gap-2 font-heading">
                  <i className="fas fa-trash-alt text-rose-600" />
                  Kelola & Hapus Soal Ujian
                </h3>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  <span className="font-semibold text-slate-700">{questionsExam.subject}</span> • Kelas {questionsExam.kelas} • Total: <span className="font-bold text-indigo-600">{examQuestions.length} Soal</span>
                </p>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={() => { void loadQuestionsForExam(questionsExam); }}
                  disabled={loadingQuestions}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 text-slate-700 bg-white hover:bg-slate-100 transition-all disabled:opacity-60 shadow-2xs">
                  <i className={`fas fa-sync ${loadingQuestions ? 'fa-spin' : ''} mr-1`} />
                  Refresh
                </button>
                <button
                  onClick={() => setShowQuestionsModal(false)}
                  className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-all flex items-center justify-center">
                  <i className="fas fa-times" />
                </button>
              </div>
            </div>

            {/* Warning Alert Banner */}
            <div className="px-4 sm:px-6 py-2.5 bg-amber-50/90 border-b border-amber-200/70 text-amber-900 text-xs flex items-center gap-2.5">
              <i className="fas fa-exclamation-triangle text-amber-600 text-sm flex-shrink-0" />
              <span>
                <strong>Akses Khusus Superadmin / Admin Ujian:</strong> Menghapus butir soal saat ujian sedang aktif akan menghapus soal tersebut dari daftar pengerjaan siswa. Lakukan dengan hati-hati.
              </span>
            </div>

            {/* Filter & Toolbar Modal */}
            <div className="px-4 sm:px-6 py-3 border-b border-slate-100 bg-white flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-1 items-center gap-2 flex-wrap">
                {/* Search */}
                <div className="relative flex-1 min-w-[200px]">
                  <input
                    type="text"
                    value={questionSearch}
                    onChange={(e) => setQuestionSearch(e.target.value)}
                    placeholder="Cari isi pertanyaan / ID soal..."
                    className="h-8.5 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all shadow-2xs"
                  />
                  <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
                </div>

                {/* Filter Type */}
                <select
                  value={questionTypeFilter}
                  onChange={(e) => setQuestionTypeFilter(e.target.value)}
                  className="h-8.5 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all shadow-2xs cursor-pointer min-w-[140px]"
                >
                  <option value="">Semua Tipe ({examQuestions.length})</option>
                  <option value="PG">Pilihan Ganda (PG)</option>
                  <option value="PG_KOMPLEKS">PG Kompleks</option>
                  <option value="BS">Benar / Salah (BS)</option>
                  <option value="JODOH">Menjodohkan</option>
                  <option value="Esai">Esai</option>
                </select>
              </div>

              {/* Bulk Action Buttons */}
              <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                {filteredExamQuestions.length > 0 && (
                  <button
                    onClick={toggleSelectAllQuestions}
                    className="h-8.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs">
                    <i className={`far ${isAllQuestionsSelected ? 'fa-check-square text-rose-600' : 'fa-square'}`} />
                    <span>{isAllQuestionsSelected ? 'Batal Pilih' : 'Pilih Semua'}</span>
                  </button>
                )}

                {selectedQuestionIds.size > 0 && (
                  <button
                    onClick={() => { void handleDeleteSelectedQuestions(); }}
                    disabled={deletingBulk}
                    className="h-8.5 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50">
                    <i className={`fas ${deletingBulk ? 'fa-circle-notch fa-spin' : 'fa-trash-alt'}`} />
                    <span>Hapus Terpilih ({selectedQuestionIds.size})</span>
                  </button>
                )}

                {examQuestions.length > 0 && (
                  <button
                    onClick={() => { void handleDeleteAllQuestions(); }}
                    disabled={deletingBulk}
                    className="h-8.5 px-3 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs disabled:opacity-50"
                    title="Hapus seluruh soal dari ujian ini sekaligus">
                    <i className="fas fa-dumpster-fire text-rose-600" />
                    <span>Hapus Semua Soal</span>
                  </button>
                )}
              </div>
            </div>

            {/* Body List Soal */}
            <div className="p-4 sm:p-6 overflow-y-auto max-h-[64vh] space-y-3.5 bg-slate-50/50">
              {loadingQuestions ? (
                <div className="p-12 text-center text-slate-400">
                  <i className="fas fa-circle-notch fa-spin text-3xl text-rose-500 mb-2" />
                  <p className="text-xs font-semibold text-slate-500">Memuat daftar butir soal...</p>
                </div>
              ) : filteredExamQuestions.length === 0 ? (
                <div className="p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">
                  <i className="fas fa-folder-open text-4xl text-slate-300 mb-2 block" />
                  <p className="text-sm font-semibold text-slate-600">
                    {examQuestions.length === 0 ? 'Belum ada soal pada ujian ini.' : 'Tidak ada soal yang cocok dengan filter / pencarian.'}
                  </p>
                </div>
              ) : (
                filteredExamQuestions.map((q, idx) => {
                  const isSelected = selectedQuestionIds.has(q.question_id);
                  const isDeleting = deletingQuestionId === q.question_id;

                  const typeBadgeColor = {
                    PG: 'bg-blue-50 text-blue-700 border-blue-200',
                    PG_KOMPLEKS: 'bg-indigo-50 text-indigo-700 border-indigo-200',
                    BS: 'bg-amber-50 text-amber-700 border-amber-200',
                    JODOH: 'bg-purple-50 text-purple-700 border-purple-200',
                    Esai: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                  }[q.type] || 'bg-slate-50 text-slate-700 border-slate-200';

                  const typeLabel = {
                    PG: 'Pilihan Ganda',
                    PG_KOMPLEKS: 'PG Kompleks',
                    BS: 'Benar / Salah',
                    JODOH: 'Menjodohkan',
                    Esai: 'Esai',
                  }[q.type] || q.type;

                  let parsedOptions: unknown[] = [];
                  if (Array.isArray(q.options)) {
                    parsedOptions = q.options;
                  } else if (typeof q.options === 'string') {
                    try { parsedOptions = JSON.parse(q.options); } catch { parsedOptions = []; }
                  }

                  return (
                    <div
                      key={q.question_id}
                      className={`rounded-xl border transition-all bg-white p-4 space-y-3 ${
                        isSelected
                          ? 'border-rose-300 ring-2 ring-rose-200 bg-rose-50/20'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}>
                      {/* Top Bar Butir Soal */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectSingleQuestion(q.question_id)}
                            className="w-4 h-4 text-rose-600 rounded border-slate-300 focus:ring-rose-500 cursor-pointer"
                          />
                          <span className="font-extrabold text-sm text-slate-800 font-heading">
                            Soal #{idx + 1}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${typeBadgeColor}`}>
                            {typeLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-semibold">
                            Poin: {q.point || 0}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                            {q.question_id}
                          </span>
                        </div>

                        {/* Tombol Hapus Soal */}
                        <button
                          onClick={() => { void handleDeleteSingleQuestion(q, idx); }}
                          disabled={isDeleting || deletingBulk}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 hover:border-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs disabled:opacity-50">
                          {isDeleting ? (
                            <i className="fas fa-circle-notch fa-spin text-rose-600" />
                          ) : (
                            <i className="fas fa-trash-alt text-rose-600" />
                          )}
                          <span>Hapus Soal</span>
                        </button>
                      </div>

                      {/* Konten Teks Soal */}
                      <div className="text-xs sm:text-sm text-slate-800 leading-relaxed max-h-40 overflow-y-auto bg-slate-50/70 p-3 rounded-lg border border-slate-100">
                        <div
                          className="prose prose-sm max-w-none break-words"
                          dangerouslySetInnerHTML={{ __html: q.content || '<p class="text-slate-400 italic">Tidak ada teks pertanyaan.</p>' }}
                        />
                        {q.image_url && (
                          <div className="mt-2.5">
                            <img
                              src={q.image_url}
                              alt="Gambar Soal"
                              onClick={() => setPreviewQuestionImage(q.image_url || null)}
                              className="max-h-32 object-contain rounded-md border border-slate-200 bg-white cursor-pointer hover:opacity-90 transition-opacity"
                              title="Klik untuk memperbesar gambar"
                            />
                          </div>
                        )}
                      </div>

                      {/* Ringkasan Opsi Jawaban */}
                      {parsedOptions.length > 0 && (
                        <div className="text-xs text-slate-600 bg-white p-2.5 rounded-lg border border-slate-100 space-y-1">
                          <p className="font-semibold text-[11px] text-slate-400 uppercase tracking-wider">
                            Pilihan Jawaban ({parsedOptions.length} opsi):
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto">
                            {parsedOptions.map((opt, optIdx) => {
                              const letter = String.fromCharCode(65 + optIdx);
                              const optText = typeof opt === 'object' && opt !== null
                                ? JSON.stringify(opt)
                                : String(opt);
                              return (
                                <div key={optIdx} className="flex items-start gap-1.5 truncate text-[11px]">
                                  <span className="font-bold text-slate-500">{letter}.</span>
                                  <span className="truncate text-slate-700">{optText}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Modal */}
            <div className="px-4 sm:px-6 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3 text-xs text-slate-500">
              <span>
                Menampilkan <strong>{filteredExamQuestions.length}</strong> dari <strong>{examQuestions.length}</strong> butir soal.
              </span>
              <button
                onClick={() => setShowQuestionsModal(false)}
                className="px-4 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold transition-all">
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Preview Gambar Soal */}
      {previewQuestionImage && (
        <div
          onClick={() => setPreviewQuestionImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm cursor-zoom-out">
          <div className="relative max-w-4xl max-h-[90vh] p-2 bg-white rounded-xl shadow-2xl overflow-hidden">
            <img
              src={previewQuestionImage}
              alt="Pratinjau Gambar Soal"
              className="max-h-[85vh] w-auto object-contain rounded-lg"
            />
            <button
              onClick={() => setPreviewQuestionImage(null)}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-slate-900/70 hover:bg-slate-900 text-white flex items-center justify-center transition-all">
              <i className="fas fa-times text-sm" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
