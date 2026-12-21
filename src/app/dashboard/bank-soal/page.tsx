'use client';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { SessionUser } from '@/types';
import { canGuruAccessScope, parseGuruScopes } from '@/lib/guru-scope';
import {
  buildClassOptionsWithJenjang,
  isJenjangClass,
  extractJenjangKelas,
  normalizeClassToken,
} from '@/lib/class-utils';
import { createAuthHeaders, isAdminOrKepsekRole } from '@/lib/role-access';
import { compressImageClientSide } from '@/lib/client-image-compressor';
import { useAutoLogoutPause } from '@/components/session-auto-logout';
import {
  getJenisUjianShortLabel,
  resolveActiveJenisUjian,
} from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import { computeBalanceTo100Plan, BalanceStrategy } from '@/lib/point-balancer';
import {
  findDuplicateQuestionGroups,
  pickDuplicateIdsToDelete,
  DuplicateCheckMode,
} from '@/lib/question-duplicates';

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
  question_level?: 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | '-';
  question_difficulty?: 'mudah' | 'sedang' | 'sulit' | '-';
  jenis_ujian?: string;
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
  correct: string; isRequired: boolean; point: string; tags: string;
};

type BlueprintResponse = {
  success: boolean;
  message?: string;
  selectedBankIds?: string[];
  selectedPreview?: Array<{
    bank_id: string;
    type: string;
    point: number;
    content: string;
  }>;
  blueprint?: {
    requestedTotal: number;
    selectedTotal: number;
    requestedByType: Record<string, number>;
    requestedByLevel: Record<string, number>;
    requestedByDifficulty: Record<string, number>;
    selectedByType: Record<string, number>;
    selectedByLevel: Record<string, number>;
    selectedByDifficulty: Record<string, number>;
    unmetByType: Record<string, number>;
    unmetByLevel: Record<string, number>;
    unmetByDifficulty: Record<string, number>;
  };
  poolSize?: number;
};

type BlueprintDraft = {
  subject: string;
  kelas: string;
  total: string;
  byType: {
    PG: string;
    PG_KOMPLEKS: string;
    BS: string;
    JODOH: string;
    Esai: string;
  };
  byLevel: {
    C1: string;
    C2: string;
    C3: string;
    C4: string;
    C5: string;
    C6: string;
  };
  byDifficulty: {
    mudah: string;
    sedang: string;
    sulit: string;
  };
  selectedBankIds: string[];
  savedAt: string;
};

type ItemAnalysisResult = {
  success: boolean;
  message?: string;
  exam?: { exam_id: string; subject: string; kelas: string };
  participants?: { total: number; upperGroup: number; lowerGroup: number };
  summary?: { avgPValue: number; avgDiscrimination: number };
  items?: Array<{
    no: number;
    question_id: string;
    type: string;
    point: number;
    content: string;
    answeredCount: number;
    correctCount: number;
    incorrectCount: number;
    pValue: number;
    difficultyLabel: string;
    discriminationIndex: number;
    optionStats: Array<{
      option: string;
      selectedCount: number;
      selectedPct: number;
      isCorrect: boolean;
    }>;
  }>;
};

interface ImportSoalPreviewItem {
  nomor: number;
  tipe: string;
  point: number | null;
  content: string;
}

type ImportSoalDetailStatus = 'valid' | 'invalid' | 'duplicate' | 'imported' | 'failed';

interface ImportSoalDetailItem {
  nomor: number;
  tipe: string;
  point: number | null;
  content: string;
  status: ImportSoalDetailStatus;
  message: string;
}

interface ImportSoalResult {
  mode: 'validate' | 'import';
  total: number;
  valid: number;
  invalid: number;
  duplicate: number;
  importable: number;
  imported: number;
  skipped: number;
  canImport: boolean;
  errors: string[];
  preview: ImportSoalPreviewItem[];
  details: ImportSoalDetailItem[];
}

interface ImportSoalHistoryItem {
  id: string;
  userID: string;
  createdAt: string;
  subject: string;
  kelas: string;
  fileName: string;
  total: number;
  valid: number;
  invalid: number;
  duplicate: number;
  importable: number;
  imported: number;
  skipped: number;
  failedInsert: number;
  status: string;
  message: string;
}

type ImportHistoryStatusFilter = 'all' | 'success' | 'no_new_question' | 'failed';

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
  subject: '', kelasList: [], type: 'PG',
  content: '', image: '', options: '', correct: '',
  isRequired: true, point: '', tags: '',
};

function normalizeImportSoalDetailStatus(raw: unknown): ImportSoalDetailStatus {
  const value = String(raw || '').toLowerCase();
  if (value === 'valid' || value === 'invalid' || value === 'duplicate' || value === 'imported' || value === 'failed') {
    return value;
  }
  return 'invalid';
}

function sanitizeFilenamePart(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || fallback;
}

function formatFileStamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}${m}${d}-${hh}${mm}${ss}`;
}

function escapeCsvCell(raw: unknown): string {
  const value = String(raw ?? '');
  return `"${value.replace(/"/g, '""')}"`;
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

function isAggregateClassFilter(raw: unknown): boolean {
  const value = String(raw || '').trim();
  return !value || isJenjangClass(value);
}

function pickOptionCaseInsensitive(options: string[], raw: unknown): string {
  const target = String(raw || '').trim().toLowerCase();
  if (!target) return '';
  return options.find((item) => item.toLowerCase() === target) || '';
}

function normalizeBankIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  );
}

function getBlueprintDraftStorageKey(userID: string): string {
  return `bank-soal-blueprint-draft:${userID}`;
}

function clearLegacyBlueprintDrafts(activeUserID = '') {
  const prefix = 'bank-soal-blueprint-draft:';
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(prefix)) keysToRemove.push(key);
    }
    if (activeUserID) keysToRemove.push(getBlueprintDraftStorageKey(activeUserID));
    Array.from(new Set(keysToRemove)).forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // abaikan jika sessionStorage tidak tersedia
  }
}

// Modal wrapper dengan React Portal, backdrop aman, keyboard Escape & scroll yang responsif
function ModalBox({ onClose, children, maxWidth = 'max-w-2xl' }: {
  onClose: () => void; children: React.ReactNode; maxWidth?: string;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 fade-in">
      {/* Clickable Backdrop */}
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      {/* Modal Container */}
      <div
        className={`relative z-10 w-full ${maxWidth} bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto animate-scaleIn max-h-[92vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}

export default function BankSoalPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [listKelas, setListKelas] = useState<string[]>([]);

  const [filterSubject, setFilterSubject] = useState('');
  const [filterKelas, setFilterKelas] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterLevel, setFilterLevel] = useState('');
  const [filterDifficulty, setFilterDifficulty] = useState('');
  const [appliedFilterSubject, setAppliedFilterSubject] = useState('');
  const [appliedFilterKelas, setAppliedFilterKelas] = useState('');
  const [appliedFilterType, setAppliedFilterType] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [editQ, setEditQ] = useState<BankQuestion | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [bankForkMode, setBankForkMode] = useState<'ORIGINAL' | 'FORK'>('ORIGINAL');
  const [bankForkTargetClass, setBankForkTargetClass] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [jodohPairs, setJodohPairs] = useState<Array<{ q: string; a: string }>>([
    { q: '', a: '' }, { q: '', a: '' }, { q: '', a: '' },
  ]);
  const [bsAnswerMap, setBsAnswerMap] = useState<Record<number, 'Benar' | 'Salah'>>({});

  const [showImport, setShowImport] = useState(false);
  const [cloneQModal, setCloneQModal] = useState<BankQuestion | null>(null);
  const [cloneBatchList, setCloneBatchList] = useState<BankQuestion[]>([]);
  const [cloneQTargetClasses, setCloneQTargetClasses] = useState<string[]>([]);
  const [cloningQ, setCloningQ] = useState(false);
  const [syncPkgModalSubject, setSyncPkgModalSubject] = useState<string | null>(null);
  const [syncPkgSourceClass, setSyncPkgSourceClass] = useState<string>('');
  const [syncPkgTargetClasses, setSyncPkgTargetClasses] = useState<string[]>([]);
  const [syncingPackage, setSyncingPackage] = useState(false);
  const [balanceSubject, setBalanceSubject] = useState<string | null>(null);
  const [balanceKelas, setBalanceKelas] = useState<string>('');
  const [balanceStrategy, setBalanceStrategy] = useState<BalanceStrategy>('even');
  const [savingBalance, setSavingBalance] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkEditIds, setBulkEditIds] = useState<string[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [importing, setImporting] = useState(false);
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [showTopPanels, setShowTopPanels] = useState(true);
  const [showPoinSummary, setShowPoinSummary] = useState(false);
  const [expandedQuestionIds, setExpandedQuestionIds] = useState<Set<string>>(new Set());

  const [previewQ, setPreviewQ] = useState<BankQuestion | null>(null);
  const [showSelectedSubjectView, setShowSelectedSubjectView] = useState(false);
  const [loadingSelectedSubjectView, setLoadingSelectedSubjectView] = useState(false);
  const [showBlueprint, setShowBlueprint] = useState(false);
  const [blueprintSubject, setBlueprintSubject] = useState('');
  const [blueprintKelas, setBlueprintKelas] = useState('');
  const [generatingBlueprint, setGeneratingBlueprint] = useState(false);
  const [blueprintTotal, setBlueprintTotal] = useState('40');
  const [blueprintTypePG, setBlueprintTypePG] = useState('0');
  const [blueprintTypePGK, setBlueprintTypePGK] = useState('0');
  const [blueprintTypeBS, setBlueprintTypeBS] = useState('0');
  const [blueprintTypeJodoh, setBlueprintTypeJodoh] = useState('0');
  const [blueprintTypeEsai, setBlueprintTypeEsai] = useState('0');
  const [blueprintLevelC1, setBlueprintLevelC1] = useState('0');
  const [blueprintLevelC2, setBlueprintLevelC2] = useState('0');
  const [blueprintLevelC3, setBlueprintLevelC3] = useState('0');
  const [blueprintLevelC4, setBlueprintLevelC4] = useState('0');
  const [blueprintLevelC5, setBlueprintLevelC5] = useState('0');
  const [blueprintLevelC6, setBlueprintLevelC6] = useState('0');
  const [blueprintDiffMudah, setBlueprintDiffMudah] = useState('0');
  const [blueprintDiffSedang, setBlueprintDiffSedang] = useState('0');
  const [blueprintDiffSulit, setBlueprintDiffSulit] = useState('0');
  const [blueprintResult, setBlueprintResult] = useState<BlueprintResponse | null>(null);
  const [blueprintSavedAt, setBlueprintSavedAt] = useState('');

  const [showAnalysis, setShowAnalysis] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<ItemAnalysisResult | null>(null);

  const importSoalFileRef = useRef<HTMLInputElement>(null);
  const [showImportSoal, setShowImportSoal] = useState(false);
  const [importingSoal, setImportingSoal] = useState(false);
  const [importSoalSubject, setImportSoalSubject] = useState('');
  const [importSoalKelas, setImportSoalKelas] = useState('');
  const [importSoalResult, setImportSoalResult] = useState<ImportSoalResult | null>(null);
  const [importSoalFile, setImportSoalFile] = useState<File | null>(null);
  const [importSoalHistory, setImportSoalHistory] = useState<ImportSoalHistoryItem[]>([]);
  const [loadingImportSoalHistory, setLoadingImportSoalHistory] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyFilterSubject, setHistoryFilterSubject] = useState('');
  const [historyFilterKelas, setHistoryFilterKelas] = useState('');
  const [historyFilterStatus, setHistoryFilterStatus] = useState<ImportHistoryStatusFilter>('all');
  const [historyFilterDateFrom, setHistoryFilterDateFrom] = useState('');
  const [historyFilterDateTo, setHistoryFilterDateTo] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadImageInfo, setUploadImageInfo] = useState<{
    originalKB: number;
    compressedKB: number;
    savingPct: number;
    width: number;
    height: number;
  } | null>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);
  const importSoalAbortRef = useRef<AbortController | null>(null);

  // FIX #3: State untuk toggle collapse per mata pelajaran
  const [collapsedMapel, setCollapsedMapel] = useState<Set<string>>(new Set());

  // Mode Soal Aktif vs Arsip Soal
  const [bankTab, setBankTab] = useState<'ACTIVE' | 'ARCHIVE'>('ACTIVE');
  const [activeJenisUjian, setActiveJenisUjian] = useState<string>('');

  // FITUR BARU: Download Word per mata pelajaran
  const [downloadingWord, setDownloadingWord] = useState<string | null>(null); // mapel yg sedang didownload

  // Fitur Cek Soal Ganda (berlaku untuk tab Aktif maupun Arsip)
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [duplicateCheckMode, setDuplicateCheckMode] = useState<DuplicateCheckMode>('exact');
  const [duplicateIgnorePeriod, setDuplicateIgnorePeriod] = useState(false);
  const [duplicateSelectedIds, setDuplicateSelectedIds] = useState<Set<string>>(new Set());
  const [deletingDuplicates, setDeletingDuplicates] = useState(false);
  const [duplicateDeleteProgress, setDuplicateDeleteProgress] = useState('');

  const isAdmin = isAdminOrKepsekRole(session?.role);

  useAutoLogoutPause(showModal || showImportSoal || showDuplicateModal);

  const modalAvailableClasses = useMemo(() => {
    if (!session || session.role !== 'Guru' || !form.subject) return listKelas;
    const scoped = listKelas.filter((k) => canGuruAccessScope(session.kelas || '', form.subject, k));
    return scoped.length > 0 ? scoped : listKelas;
  }, [session, form.subject, listKelas]);

  const loadQuestions = useCallback(async (
    s: SessionUser,
    subject: string,
    kelas: string,
    type: string,
    tab: 'ACTIVE' | 'ARCHIVE' = bankTab
  ) => {
    setLoading(true);
    const params = new URLSearchParams({
      userID: s.userID,
      token: s.token,
      subject,
      kelas,
      type,
      jenis_ujian: tab === 'ARCHIVE' ? 'ARCHIVE' : 'ACTIVE',
    });
    const res = await fetch(`/api/question-bank?${params}`);
    const data = await res.json();
    setQuestions(Array.isArray(data) ? data : []);
    setAppliedFilterSubject(subject);
    setAppliedFilterKelas(kelas);
    setAppliedFilterType(type);
    setLoading(false);
  }, [bankTab]);

  const [pullingArchive, setPullingArchive] = useState(false);

  const pullFromArchive = useCallback(async (opts: {
    bankIds?: string[];
    subject?: string;
    label?: string;
  }) => {
    if (!session || pullingArchive) return;
    const ids = (opts.bankIds || []).filter(Boolean);
    const targetLabel = opts.label || (ids.length > 0 ? `${ids.length} soal terpilih` : opts.subject ? `seluruh soal arsip ${opts.subject}` : 'soal arsip');
    const periodLabel = activeJenisUjian || 'periode saat ini';

    if (!window.confirm(
      `Tarik / impor ${targetLabel} dari Arsip (Periode Lain) ke periode aktif saat ini (${periodLabel})?\n\nSoal yang ditarik juga akan otomatis masuk ke menu Administrasi Soal (Kisi-Kisi Soal).`
    )) {
      return;
    }

    setPullingArchive(true);
    try {
      const res = await fetch('/api/question-bank/import-archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          bankIds: ids,
          subject: opts.subject || appliedFilterSubject || '',
          kelas: appliedFilterKelas || '',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(data.message || 'Gagal menarik soal dari arsip.');
        return;
      }
      alert(data.message || 'Berhasil menarik soal dari arsip ke periode aktif.');
      setSelectedIds(new Set());
      setBankTab('ACTIVE');
      await loadQuestions(session, appliedFilterSubject, appliedFilterKelas, appliedFilterType, 'ACTIVE');
    } catch {
      alert('Terjadi kesalahan jaringan saat menarik soal arsip.');
    } finally {
      setPullingArchive(false);
    }
  }, [session, pullingArchive, activeJenisUjian, appliedFilterSubject, appliedFilterKelas, appliedFilterType, loadQuestions]);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    async function loadInitialData() {
      let nextMapel: string[] = [];
      let nextKelas: string[] = [];
      try {
        const cfg = (await fetchAppConfigClient()) || {};
        const nextActiveJenisUjian = resolveActiveJenisUjian(cfg);
        setActiveJenisUjian(nextActiveJenisUjian);
        nextMapel = normalizeStringList(cfg.listMapel);
        nextKelas = normalizeStringList(cfg.listKelas);

        if (s.role === 'Guru') {
          const scopes = parseGuruScopes(s.kelas || '');
          if (scopes.length === 0) {
            nextMapel = [];
            nextKelas = [];
          } else {
            const scopeSubjects = Array.from(new Set(scopes.map(scope => scope.subject)));
            nextMapel = scopeSubjects;

            const scopedClasses = Array.from(new Set(scopes.flatMap(scope => scope.kelas)));
            if (scopedClasses.length > 0) {
              const scopedOptions = buildClassOptionsWithJenjang(scopedClasses);
              const configOptions = buildClassOptionsWithJenjang(nextKelas);
              const allowedKelas = new Set(scopedOptions.map(value => value.toLowerCase()));
              nextKelas = configOptions.filter(kelas => allowedKelas.has(kelas.toLowerCase()));
              if (nextKelas.length === 0) {
                nextKelas = scopedOptions;
              }
            }
          }
        }

        nextKelas = buildClassOptionsWithJenjang(nextKelas);
      } catch {
        nextMapel = [];
        nextKelas = [];
      }
      setListMapel(nextMapel);
      setListKelas(nextKelas);
      const isGuruRole = String(s.role || '').toLowerCase() === 'guru';
      const defaultSubjectFilter = (isGuruRole || nextMapel.length === 1) && nextMapel.length > 0
        ? nextMapel[0]
        : '';
      const defaultKelasFilter = '';
      const defaultTypeFilter = '';

      setFilterSubject(defaultSubjectFilter);
      setFilterKelas(defaultKelasFilter);
      setFilterType(defaultTypeFilter);

      // Form tambah soal tetap diarahkan ke mapel pertama yang tersedia
      setForm(f => ({ ...f, subject: nextMapel[0] || '' }));

      const nextBlueprintSubject = defaultSubjectFilter || nextMapel[0] || '';
      const nextBlueprintKelas = defaultKelasFilter || nextKelas[0] || '';
      if (s.userID) {
        clearLegacyBlueprintDrafts(s.userID);
      }
      setShowBlueprint(false);
      setShowAnalysis(false);
      setBlueprintResult(null);
      setAnalysisResult(null);
      setBlueprintSavedAt('');
      setSelectedIds(new Set());
      setBlueprintSubject(nextBlueprintSubject);
      setBlueprintKelas(nextBlueprintKelas);

      await loadQuestions(s, defaultSubjectFilter, defaultKelasFilter, defaultTypeFilter, 'ACTIVE');
      if (isAdminOrKepsekRole(s.role)) {
        await reloadExams(s);
      } else {
        setExams([]);
      }
    }

    void loadInitialData();
  }, []);

  const reloadExams = useCallback(async (s: SessionUser) => {
    try {
      const res = await fetch('/api/exams', { headers: createAuthHeaders(s) });
      const data = await res.json();
      setExams(Array.isArray(data) ? data : []);
    } catch {
      setExams([]);
    }
  }, []);

  function handleTabChange(nextTab: 'ACTIVE' | 'ARCHIVE') {
    setBankTab(nextTab);
    setSelectedIds(new Set());
    setDuplicateSelectedIds(new Set());
    setShowDuplicateModal(false);
    if (session) {
      void loadQuestions(session, filterSubject, filterKelas, filterType, nextTab);
    }
  }

  function applyFilter() {
    if (session) void loadQuestions(session, filterSubject, filterKelas, filterType, bankTab);
  }

  async function openSelectedSubjectView() {
    if (!session) return;
    if (!filterSubject) {
      alert('Pilih mata pelajaran terlebih dahulu.');
      return;
    }
    setLoadingSelectedSubjectView(true);
    try {
      await loadQuestions(session, filterSubject, filterKelas, filterType, bankTab);
      setShowSelectedSubjectView(true);
    } finally {
      setLoadingSelectedSubjectView(false);
    }
  }

  function openNew() {
    setEditQ(null);
    setBulkEditIds([]);
    const nextSubject = filterSubject || listMapel[0] || '';
    setForm({ ...EMPTY_FORM, subject: nextSubject, kelasList: filterKelas ? [filterKelas] : [] });
    setJodohPairs([{ q: '', a: '' }, { q: '', a: '' }, { q: '', a: '' }]);
    setBsAnswerMap({});
    setShowModal(true);
  }

  function openEdit(q: BankQuestion) {
    setBulkEditIds([]);
    setEditQ(q);
    const kelasList = String(q.kelas || '').split(',').map(k => k.trim()).filter(Boolean);
    const singleKelas = kelasList.length > 0 ? [kelasList[0]] : [];
    const qKelas = String(q.kelas || '').trim();
    const isMultiOrJenjang = isJenjangClass(qKelas) || qKelas.includes(',');
    const jenjang = extractJenjangKelas(qKelas);
    const relatedClasses = isMultiOrJenjang
      ? (qKelas.includes(',')
          ? qKelas.split(',').map(k => k.trim()).filter(Boolean)
          : listKelas.filter(k => extractJenjangKelas(k) === jenjang))
      : [];
    setBankForkMode('ORIGINAL');
    setBankForkTargetClass(relatedClasses[0] || listKelas.find(k => extractJenjangKelas(k) === jenjang) || '');
    if (q.type === 'JODOH') {
      try {
        const pairs = Array.isArray(q.options)
          ? q.options as Array<{ q: string; a: string }>
          : JSON.parse(String(q.options || '[]'));
        setJodohPairs(pairs.length > 0 ? pairs : [{ q: '', a: '' }, { q: '', a: '' }]);
      } catch { setJodohPairs([{ q: '', a: '' }, { q: '', a: '' }]); }
      setBsAnswerMap({});
      setForm({
        subject: q.subject,
        kelasList: singleKelas,
        type: q.type,
        content: String(q.content || '').replace(/<br\s*\/?>/gi, '\n'),
        image: q.image_url || '',
        options: '',
        correct: q.correct_answer,
        isRequired: q.is_required,
        point: String(q.point ?? ''),
        tags: (q.tags || []).join(', '),
      });
    } else {
      const opts = Array.isArray(q.options) ? (q.options as string[]).join('\n') : String(q.options || '');
      if (q.type === 'BS') setBsAnswerMap(parseBSCorrectAnswer(String(q.correct_answer || '')));
      else setBsAnswerMap({});
      setForm({
        subject: q.subject,
        kelasList: singleKelas,
        type: q.type,
        content: String(q.content || '').replace(/<br\s*\/?>/gi, '\n'),
        image: q.image_url || '',
        options: opts,
        correct: q.correct_answer,
        isRequired: q.is_required,
        point: String(q.point ?? ''),
        tags: (q.tags || []).join(', '),
      });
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
    setForm(f => ({ ...f, kelasList: f.kelasList.includes(k) ? f.kelasList.filter(x => x !== k) : [...f.kelasList, k] }));
  }

  async function saveToQuestionBankWithRetry(payload: Record<string, unknown>, method: 'POST' | 'PUT') {
    let lastMessage = 'Gagal menyimpan. Coba ulangi lagi.';
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch('/api/question-bank', {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        let data: { success?: boolean; message?: string } | null = null;
        try {
          data = (await res.json()) as { success?: boolean; message?: string };
        } catch {
          data = null;
        }
        if (data?.success) return data;

        const msgText = String(data?.message || (!res.ok ? `HTTP ${res.status}` : 'Gagal menyimpan.'));
        lastMessage = msgText;
        const msg = msgText.toLowerCase();
        const shouldRetry = res.status >= 500 || msg.includes('sesi tidak valid') || msg.includes('akses ditolak');
        if (attempt < 2 && shouldRetry) {
          await new Promise(r => setTimeout(r, 260));
          continue;
        }
        return data || { success: false, message: msgText };
      } catch (err) {
        lastMessage = `Gangguan koneksi saat menyimpan (${String(err)}).`;
        if (attempt < 2) {
          await new Promise(r => setTimeout(r, 260));
          continue;
        }
      }
    }
    return { success: false, message: lastMessage };
  }

  async function save() {
    if (!session) return;
    if (!form.subject.trim()) { alert('Pilih mata pelajaran terlebih dahulu.'); return; }
    if (!form.content.trim()) { alert('Isi soal wajib diisi.'); return; }
    const isEssay = form.type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseFloat(String(form.point || '').replace(',', '.'));
    if (!isEssay && (!Number.isFinite(parsedPoint) || parsedPoint <= 0)) {
      alert('Bobot nilai wajib diisi dan harus lebih dari 0.');
      return;
    }
    const isBulkMode = bulkEditIds.length > 0;
    if (form.kelasList.length === 0) { alert('Pilih minimal satu kelas.'); return; }

    let parsedOptions: unknown = [];
    let correctValue = form.correct;
    if (form.type === 'PG' || form.type === 'PG_KOMPLEKS' || form.type === 'BS') {
      parsedOptions = form.options.split('\n').map(o => o.trim()).filter(Boolean);
      if (form.type === 'BS') {
        const statements = parsedOptions as string[];
        if (statements.length < 2) {
          alert('Soal Benar/Salah minimal berisi 2 pernyataan.');
          return;
        }

        const missing = statements
          .map((_, idx) => idx)
          .filter(idx => !bsAnswerMap[idx]);
        if (missing.length > 0) {
          const nomor = missing.map(i => i + 1).join(', ');
          alert(`Pilih kunci Benar/Salah untuk pernyataan nomor: ${nomor}`);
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
        return;
      }
    }

    const tagsArr = form.tags.split(',').map(t => t.trim()).filter(Boolean);
    setSaving(true);
    try {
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
          point: parsedPoint,
          tags: tagsArr,
        };
        const data = await saveToQuestionBankWithRetry(payload, 'PUT');
        if (!data.success) { alert(data.message); return; }
        alert(`Berhasil update massal ${bulkEditIds.length} soal.`);
      } else if (editQ) {
        const isForking = bankForkMode === 'FORK' && Boolean(bankForkTargetClass);
        const payload = {
          userID: session.userID,
          token: session.token,
          bankId: editQ.bank_id,
          forkClass: isForking ? bankForkTargetClass : undefined,
          targetKelasList: isForking ? undefined : form.kelasList,
          oldContent: editQ.content,
          subject: form.subject,
          kelas: isForking ? bankForkTargetClass : (form.kelasList[0] || String(editQ.kelas || '')),
          type: form.type,
          content: form.content,
          image: form.image,
          options: parsedOptions,
          correct: correctValue,
          isRequired: form.isRequired,
          point: parsedPoint,
          tags: tagsArr,
        };
        const data = await saveToQuestionBankWithRetry(payload, 'PUT');
        if (!data.success) { alert(data.message); return; }
        if (data.message) {
          alert(data.message);
        }
      } else {
        for (const kelas of form.kelasList) {
          const payload = { userID: session.userID, token: session.token, subject: form.subject, kelas, type: form.type, content: form.content, image: form.image, options: parsedOptions, correct: correctValue, isRequired: form.isRequired, point: parsedPoint, tags: tagsArr };
          const data = await saveToQuestionBankWithRetry(payload, 'POST');
          if (!data.success) { alert(`Gagal simpan kelas ${kelas}: ${data.message}`); return; }
          await new Promise(r => setTimeout(r, 15));
        }
      }
      setShowModal(false);
      setBulkEditIds([]);
      setSelectedIds(new Set());
      void loadQuestions(session, filterSubject, filterKelas, filterType);
    } catch (err) {
      alert('Terjadi kesalahan saat menyimpan soal: ' + String(err));
    } finally {
      setSaving(false);
    }
  }

  function openCloneQModal(q: BankQuestion) {
    setCloneQModal(q);
    setCloneBatchList([q]);
    const sourceKelas = String(q.kelas || '').trim();
    const sourceJenjang = extractJenjangKelas(sourceKelas);
    const siblingClasses = listKelas.filter((k) => {
      const j = extractJenjangKelas(k);
      return j === sourceJenjang && k !== sourceKelas;
    });
    setCloneQTargetClasses(siblingClasses.length > 0 ? [siblingClasses[0]] : []);
  }

  function openBulkCloneModal(customList?: BankQuestion[]) {
    const list =
      customList && customList.length > 0
        ? customList
        : visibleQuestions.filter((q) => selectedIds.has(q.bank_id));

    if (list.length === 0) {
      alert('Pilih minimal satu soal terlebih dahulu untuk dikloning.');
      return;
    }

    const firstQ = list[0];
    setCloneQModal(firstQ);
    setCloneBatchList(list);

    const sourceClasses = Array.from(new Set(list.map((q) => String(q.kelas || '').trim()).filter(Boolean)));
    const sourceJenjang = extractJenjangKelas(firstQ.kelas || '');
    const siblingClasses = listKelas.filter((k) => {
      const j = extractJenjangKelas(k);
      if (sourceClasses.length === 1 && k === sourceClasses[0]) return false;
      return j === sourceJenjang;
    });
    setCloneQTargetClasses(siblingClasses.length > 0 ? [siblingClasses[0]] : []);
  }

  async function handleExecuteCloneQ() {
    if (!session || !cloneQModal) return;
    if (cloneQTargetClasses.length === 0) {
      alert('Pilih minimal satu kelas tujuan untuk kloning.');
      return;
    }
    const activeCloneList = cloneBatchList.length > 0 ? cloneBatchList : [cloneQModal];
    setCloningQ(true);
    try {
      const res = await fetch('/api/question-bank/duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          sourceBankId: activeCloneList[0].bank_id,
          sourceBankIds: activeCloneList.map((item) => item.bank_id),
          targetKelasList: cloneQTargetClasses,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || `${activeCloneList.length} butir soal berhasil dikloning ke kelas ${cloneQTargetClasses.join(', ')}!`);
        setCloneQModal(null);
        setCloneBatchList([]);
        setCloneQTargetClasses([]);
        setSelectedIds(new Set());
        loadQuestions(session, filterSubject, filterKelas, filterType);
      } else {
        alert(data.message || 'Gagal mengkloning butir soal.');
      }
    } catch (e) {
      alert('Terjadi kesalahan saat mengkloning butir soal: ' + String(e));
    } finally {
      setCloningQ(false);
    }
  }

  async function duplicateQ(q: BankQuestion) {
    openCloneQModal(q);
  }

  function openSyncPackageModal(subject: string) {
    setSyncPkgModalSubject(subject);
    const classCountMap: Record<string, number> = {};
    for (const q of questions) {
      if (q.subject === subject) {
        const k = String(q.kelas || '').trim();
        classCountMap[k] = (classCountMap[k] || 0) + 1;
      }
    }
    const sortedClassesWithQ = Object.keys(classCountMap).sort((a, b) => (classCountMap[b] || 0) - (classCountMap[a] || 0));
    const defaultSource = (filterKelas && classCountMap[filterKelas]) ? filterKelas : (sortedClassesWithQ[0] || listKelas[0] || '');
    setSyncPkgSourceClass(defaultSource);

    const defaultSourceJenjang = extractJenjangKelas(defaultSource);
    const siblings = listKelas.filter(k => {
      if (k === defaultSource) return false;
      if (defaultSourceJenjang) return extractJenjangKelas(k) === defaultSourceJenjang;
      return true;
    });
    setSyncPkgTargetClasses(siblings);
  }

  async function handleExecuteSyncPackage() {
    if (!session || !syncPkgModalSubject || !syncPkgSourceClass) return;
    if (syncPkgTargetClasses.length === 0) {
      alert('Pilih minimal satu kelas tujuan untuk disinkronkan.');
      return;
    }
    setSyncingPackage(true);
    try {
      const res = await fetch('/api/question-bank/sync-package', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          subject: syncPkgModalSubject,
          sourceKelas: syncPkgSourceClass,
          targetClasses: syncPkgTargetClasses,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        setSyncPkgModalSubject(null);
        setSyncPkgTargetClasses([]);
        loadQuestions(session, filterSubject, filterKelas, filterType);
      } else {
        alert(data.message || 'Gagal menyinkronkan paket soal.');
      }
    } catch (err) {
      alert('Terjadi kesalahan: ' + String(err));
    } finally {
      setSyncingPackage(false);
    }
  }

  const balanceClassSummaries = useMemo(() => {
    if (!balanceSubject) return [];
    const byClass = new Map<string, { kelas: string; nonEssayCount: number; essayCount: number; totalPoint: number }>();
    for (const q of questions) {
      if (q.subject !== balanceSubject) continue;
      const k = String(q.kelas || '').trim();
      if (!k) continue;
      const entry = byClass.get(k) || { kelas: k, nonEssayCount: 0, essayCount: 0, totalPoint: 0 };
      if (q.type === 'Esai') {
        entry.essayCount += 1;
      } else {
        entry.nonEssayCount += 1;
        entry.totalPoint += Number(q.point || 0);
      }
      byClass.set(k, entry);
    }
    return Array.from(byClass.values()).sort((a, b) =>
      a.kelas.localeCompare(b.kelas, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [balanceSubject, questions]);

  const balancePlan = useMemo(() => {
    if (!balanceSubject || !balanceKelas) return null;
    const targetQuestions = questions.filter(
      (q) =>
        q.subject === balanceSubject &&
        normalizeClassToken(q.kelas) === normalizeClassToken(balanceKelas)
    );
    return computeBalanceTo100Plan(
      targetQuestions.map((q) => ({
        bank_id: q.bank_id,
        type: q.type,
        point: Number(q.point || 0),
        content: stripHtml(q.content),
      })),
      balanceStrategy
    );
  }, [balanceSubject, balanceKelas, balanceStrategy, questions]);

  function openBalanceModal(subject: string) {
    setBalanceSubject(subject);
    setBalanceStrategy('even');
    const subjectClasses = Array.from(
      new Set(
        questions
          .filter((q) => q.subject === subject)
          .map((q) => String(q.kelas || '').trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const preferred =
      appliedFilterKelas &&
      !isJenjangClass(appliedFilterKelas) &&
      subjectClasses.some((c) => normalizeClassToken(c) === normalizeClassToken(appliedFilterKelas))
        ? appliedFilterKelas
        : subjectClasses[0] || '';
    setBalanceKelas(preferred);
  }

  async function handleApplyBalancePoints() {
    if (!session || !balanceSubject || !balanceKelas || !balancePlan || !balancePlan.possible) return;
    if (balancePlan.changes.length === 0) {
      alert(`Total poin non-Esai kelas ${balanceKelas} sudah tepat 100.`);
      return;
    }
    setSavingBalance(true);
    try {
      const res = await fetch('/api/question-bank/balance-points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          subject: balanceSubject,
          kelas: balanceKelas,
          updates: balancePlan.changes.map((c) => ({
            bank_id: c.bank_id,
            point: c.newPoint,
          })),
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || `Poin kelas ${balanceKelas} berhasil disesuaikan menjadi 100.`);
        setBalanceSubject(null);
        setBalanceKelas('');
        loadQuestions(session, filterSubject, filterKelas, filterType);
      } else {
        alert(data.message || 'Gagal menyesuaikan poin soal.');
      }
    } catch (err) {
      alert('Terjadi kesalahan: ' + String(err));
    } finally {
      setSavingBalance(false);
    }
  }

  function toggleExpandQuestion(bankId: string) {
    setExpandedQuestionIds(prev => {
      const next = new Set(prev);
      if (next.has(bankId)) next.delete(bankId);
      else next.add(bankId);
      return next;
    });
  }

  function toggleExpandAllQuestions() {
    if (expandedQuestionIds.size === visibleQuestionIds.length && visibleQuestionIds.length > 0) {
      setExpandedQuestionIds(new Set());
    } else {
      setExpandedQuestionIds(new Set(visibleQuestionIds));
    }
  }

  async function deleteQ(bankId: string) {
    if (!session) return;
    const isKepsek = session.role === 'Kepala Sekolah';
    const msg = isKepsek
      ? '[Mode Pengawasan Kepala Sekolah]\nHapus butir soal ini secara permanen? Tindakan ini tidak dapat dibatalkan.'
      : 'Hapus butir soal ini secara permanen? Tindakan ini tidak dapat dibatalkan.';
    if (!confirm(msg)) return;
    try {
      const res = await fetch('/api/question-bank', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userID: session.userID, token: session.token, bankId }),
      });
      const data = await res.json();
      if (data.success) {
        setExpandedQuestionIds(prev => {
          const next = new Set(prev);
          next.delete(bankId);
          return next;
        });
        setSelectedIds(prev => {
          const next = new Set(prev);
          next.delete(bankId);
          return next;
        });
        loadQuestions(session, filterSubject, filterKelas, filterType);
      } else {
        alert(data.message || 'Gagal menghapus butir soal.');
      }
    } catch {
      alert('Terjadi kesalahan saat menghapus butir soal.');
    }
  }

  async function deleteSelectedQuestions() {
    if (!session || selectedIds.size === 0 || deletingSelected) return;
    const targetIds = Array.from(selectedIds);
    const isKepsek = session.role === 'Kepala Sekolah';
    const bulkMsg = isKepsek
      ? `[Mode Pengawasan Kepala Sekolah]\nHapus ${targetIds.length} butir soal yang dipilih secara permanen? Tindakan ini tidak dapat dibatalkan.`
      : `Hapus ${targetIds.length} butir soal yang dipilih secara permanen? Tindakan ini tidak dapat dibatalkan.`;
    if (!confirm(bulkMsg)) {
      return;
    }
    setDeletingSelected(true);
    try {
      const res = await fetch('/api/question-bank', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userID: session.userID, token: session.token, bankIds: targetIds }),
      });
      const data = await res.json();
      if (data.success) {
        setExpandedQuestionIds(prev => {
          const next = new Set(prev);
          targetIds.forEach(id => next.delete(id));
          return next;
        });
        setSelectedIds(prev => {
          const next = new Set(prev);
          targetIds.forEach(id => next.delete(id));
          return next;
        });
        loadQuestions(session, filterSubject, filterKelas, filterType);
        alert(`${data.deleted ?? targetIds.length} butir soal berhasil dihapus.`);
      } else {
        alert(data.message || 'Gagal menghapus soal terpilih.');
      }
    } catch {
      alert('Terjadi kesalahan saat menghapus soal terpilih.');
    } finally {
      setDeletingSelected(false);
    }
  }

  async function importToExam() {
    if (!session || !isAdmin || !selectedExam || selectedIds.size === 0) return;
    setImporting(true);
    const res = await fetch('/api/question-bank/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userID: session.userID, token: session.token, examId: selectedExam, bankIds: Array.from(selectedIds) }) });
    const data = await res.json();
    if (data.success) { alert(`${data.imported} soal berhasil diimport!`); setShowImport(false); setSelectedIds(new Set()); setSelectedExam(''); }
    else alert('Gagal: ' + data.message);
    setImporting(false);
  }

  function parseBlueprintCount(raw: string): number {
    const n = Number(raw || 0);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.floor(n);
  }

  function persistBlueprintDraft(selectedBankIds?: string[]): boolean {
    if (!session?.userID) return false;
    const payload: BlueprintDraft = {
      subject: blueprintSubject,
      kelas: blueprintKelas,
      total: blueprintTotal,
      byType: {
        PG: blueprintTypePG,
        PG_KOMPLEKS: blueprintTypePGK,
        BS: blueprintTypeBS,
        JODOH: blueprintTypeJodoh,
        Esai: blueprintTypeEsai,
      },
      byLevel: {
        C1: blueprintLevelC1,
        C2: blueprintLevelC2,
        C3: blueprintLevelC3,
        C4: blueprintLevelC4,
        C5: blueprintLevelC5,
        C6: blueprintLevelC6,
      },
      byDifficulty: {
        mudah: blueprintDiffMudah,
        sedang: blueprintDiffSedang,
        sulit: blueprintDiffSulit,
      },
      selectedBankIds: normalizeBankIdList(selectedBankIds ?? Array.from(selectedIds)),
      savedAt: new Date().toISOString(),
    };

    try {
      sessionStorage.setItem(getBlueprintDraftStorageKey(session.userID), JSON.stringify(payload));
      setBlueprintSavedAt(payload.savedAt);
      return true;
    } catch {
      return false;
    }
  }

  function saveBlueprintDraft() {
    if (!session) return;
    const selectedFromResult = normalizeBankIdList(blueprintResult?.selectedBankIds);
    const selected = selectedFromResult.length > 0 ? selectedFromResult : Array.from(selectedIds);
    const saved = persistBlueprintDraft(selected);
    if (saved) {
      alert('Draft blueprint berhasil disimpan.');
    } else {
      alert('Gagal menyimpan draft blueprint di browser ini.');
    }
  }

  async function saveGeneratedBlueprint() {
    if (!session) return;
    if (!blueprintResult?.success) {
      alert('Generate blueprint terlebih dahulu.');
      return;
    }

    const selected = normalizeBankIdList(blueprintResult.selectedBankIds);
    if (selected.length === 0) {
      alert('Tidak ada soal hasil generate yang dapat disimpan.');
      return;
    }

    setSelectedIds(new Set(selected));
    const saved = persistBlueprintDraft(selected);

    setFilterSubject(blueprintSubject);
    setFilterKelas(blueprintKelas);
    await loadQuestions(session, blueprintSubject, blueprintKelas, filterType);

    alert(
      saved
        ? `Hasil blueprint tersimpan. ${selected.length} soal menjadi pilihan aktif.`
        : `Hasil blueprint diterapkan (${selected.length} soal), namun draft browser gagal disimpan.`
    );
  }

  function formatBlueprintSavedAt(raw: string): string {
    if (!raw) return '-';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('id-ID', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async function generateBlueprint() {
    if (!session) return;
    if (!blueprintSubject || !blueprintKelas) {
      alert('Pilih Mapel dan Kelas pada blueprint terlebih dahulu.');
      return;
    }

    const total = Math.max(1, parseBlueprintCount(blueprintTotal) || 40);
    const byType = {
      PG: parseBlueprintCount(blueprintTypePG),
      PG_KOMPLEKS: parseBlueprintCount(blueprintTypePGK),
      BS: parseBlueprintCount(blueprintTypeBS),
      JODOH: parseBlueprintCount(blueprintTypeJodoh),
      Esai: parseBlueprintCount(blueprintTypeEsai),
    };
    const byLevel = {
      C1: parseBlueprintCount(blueprintLevelC1),
      C2: parseBlueprintCount(blueprintLevelC2),
      C3: parseBlueprintCount(blueprintLevelC3),
      C4: parseBlueprintCount(blueprintLevelC4),
      C5: parseBlueprintCount(blueprintLevelC5),
      C6: parseBlueprintCount(blueprintLevelC6),
    };
    const byDifficulty = {
      mudah: parseBlueprintCount(blueprintDiffMudah),
      sedang: parseBlueprintCount(blueprintDiffSedang),
      sulit: parseBlueprintCount(blueprintDiffSulit),
    };

    setGeneratingBlueprint(true);
    try {
      const res = await fetch('/api/question-bank/blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          subject: blueprintSubject,
          kelas: blueprintKelas,
          totalQuestions: total,
          byType,
          byLevel,
          byDifficulty,
        }),
      });
      const data = await res.json() as BlueprintResponse;
      setBlueprintResult(data);
      if (!data.success) {
        alert(data.message || 'Blueprint gagal dibuat.');
        return;
      }
      const selected = Array.isArray(data.selectedBankIds) ? data.selectedBankIds : [];
      if (selected.length === 0) {
        alert('Blueprint selesai, tetapi belum ada soal yang bisa dipilih.');
        return;
      }
      alert(`Blueprint selesai. ${selected.length} soal siap disimpan. Klik "Simpan Hasil Generate".`);
    } finally {
      setGeneratingBlueprint(false);
    }
  }

  async function loadItemAnalysis() {
    if (!session || !selectedExam) {
      alert('Pilih ujian terlebih dahulu untuk melihat analitik butir.');
      return;
    }
    setAnalysisLoading(true);
    setShowAnalysis(true);
    try {
      const params = new URLSearchParams({
        userID: session.userID,
        token: session.token,
        examId: selectedExam,
      });
      const res = await fetch(`/api/question-bank/item-analysis?${params.toString()}`);
      const data = await res.json() as ItemAnalysisResult;
      setAnalysisResult(data);
      if (!data.success) {
        alert(data.message || 'Gagal memuat analitik butir.');
      }
    } finally {
      setAnalysisLoading(false);
    }
  }

  function mapImportSoalResult(data: Record<string, unknown>): ImportSoalResult {
    const mode = String(data.mode || 'import') === 'validate' ? 'validate' : 'import';
    const preview = Array.isArray(data.preview) ? data.preview as ImportSoalPreviewItem[] : [];
    const duplicate = Number(data.duplicate || 0);
    const valid = Number(data.valid || 0);
    const details = Array.isArray(data.details)
      ? data.details.map((item) => {
        const raw = item as Record<string, unknown>;
        return {
          nomor: Number(raw.nomor || 0),
          tipe: String(raw.tipe || ''),
          point: raw.point === null || raw.point === undefined ? null : Number(raw.point),
          content: String(raw.content || ''),
          status: normalizeImportSoalDetailStatus(raw.status),
          message: String(raw.message || ''),
        } satisfies ImportSoalDetailItem;
      })
      : [];

    return {
      mode,
      total: Number(data.total || 0),
      valid,
      invalid: Number(data.invalid || 0),
      duplicate,
      importable: Number(data.importable ?? Math.max(0, valid - duplicate)),
      imported: Number(data.imported || 0),
      skipped: Number(data.skipped || 0),
      canImport: Boolean(data.canImport),
      errors: Array.isArray(data.errors) ? data.errors as string[] : [],
      preview,
      details,
    };
  }

  function getImportSoalDetailStatus(status: ImportSoalDetailStatus) {
    if (status === 'imported') return { label: 'Tersimpan', className: 'bg-green-50 text-green-700 border-green-200' };
    if (status === 'failed') return { label: 'Gagal Simpan', className: 'bg-red-50 text-red-700 border-red-200' };
    if (status === 'duplicate') return { label: 'Duplikat', className: 'bg-amber-50 text-amber-700 border-amber-200' };
    if (status === 'valid') return { label: 'Valid', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    return { label: 'Tidak Valid', className: 'bg-amber-50 text-amber-700 border-amber-200' };
  }

  function getImportHistoryStatusInfo(status: string) {
    if (status === 'success') return { label: 'Sukses', className: 'bg-green-50 text-green-700 border-green-200' };
    if (status === 'no_new_question') return { label: 'Tidak Ada Soal Baru', className: 'bg-amber-50 text-amber-700 border-amber-200' };
    return { label: 'Gagal', className: 'bg-red-50 text-red-700 border-red-200' };
  }

  function formatImportHistoryTime(raw: string) {
    if (!raw) return '-';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('id-ID', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  interface FetchImportHistoryOptions {
    page?: number;
    append?: boolean;
    filterSubject?: string;
    filterKelas?: string;
    filterStatus?: ImportHistoryStatusFilter;
    filterDateFrom?: string;
    filterDateTo?: string;
  }

  async function fetchImportSoalHistory(currentSession?: SessionUser | null, options?: FetchImportHistoryOptions) {
    const s = currentSession || session;
    if (!s) return;
    const HISTORY_PAGE_SIZE = 8;
    const page = Number(options?.page || 1);
    const append = Boolean(options?.append && page > 1);
    const subjectFilter = options?.filterSubject ?? historyFilterSubject;
    const kelasFilter = options?.filterKelas ?? historyFilterKelas;
    const statusFilter = options?.filterStatus ?? historyFilterStatus;
    const dateFromFilter = options?.filterDateFrom ?? historyFilterDateFrom;
    const dateToFilter = options?.filterDateTo ?? historyFilterDateTo;

    setLoadingImportSoalHistory(true);
    try {
      const params = new URLSearchParams({
        userID: s.userID,
        token: s.token,
        limit: String(HISTORY_PAGE_SIZE),
        page: String(page),
      });
      if (subjectFilter) params.set('subject', subjectFilter);
      if (kelasFilter) params.set('kelas', kelasFilter);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      if (dateFromFilter) params.set('dateFrom', dateFromFilter);
      if (dateToFilter) params.set('dateTo', dateToFilter);

      const res = await fetch(`/api/question-bank/import-soal-history?${params.toString()}`);
      const data = await res.json();
      if (!data.success) return;

      const history = Array.isArray(data.history)
        ? data.history.map((item: unknown) => {
          const raw = item as Record<string, unknown>;
          return {
            id: String(raw.id || ''),
            userID: String(raw.userID || ''),
            createdAt: String(raw.createdAt || ''),
            subject: String(raw.subject || '-'),
            kelas: String(raw.kelas || '-'),
            fileName: String(raw.fileName || '-'),
            total: Number(raw.total || 0),
            valid: Number(raw.valid || 0),
            invalid: Number(raw.invalid || 0),
            duplicate: Number(raw.duplicate || 0),
            importable: Number(raw.importable || 0),
            imported: Number(raw.imported || 0),
            skipped: Number(raw.skipped || 0),
            failedInsert: Number(raw.failedInsert || 0),
            status: String(raw.status || 'unknown'),
            message: String(raw.message || ''),
          } satisfies ImportSoalHistoryItem;
        })
        : [];

      const pagination = (data.pagination || {}) as Record<string, unknown>;
      const hasMore = Boolean(pagination.hasMore);
      const total = Number(pagination.total || history.length);

      setImportSoalHistory((prev) => {
        if (!append) return history;
        const merged = [...prev, ...history];
        const unique = new Map<string, ImportSoalHistoryItem>();
        merged.forEach((item) => unique.set(item.id, item));
        return Array.from(unique.values());
      });
      setHistoryPage(page);
      setHistoryHasMore(hasMore);
      setHistoryTotal(total);
    } catch {
      // ignore error, UI tetap berjalan
    } finally {
      setLoadingImportSoalHistory(false);
    }
  }

  function resetImportHistoryFilter() {
    setHistoryFilterSubject('');
    setHistoryFilterKelas('');
    setHistoryFilterStatus('all');
    setHistoryFilterDateFrom('');
    setHistoryFilterDateTo('');
    setHistoryPage(1);
  }

  function downloadImportSoalReport(format: 'csv' | 'txt') {
    if (!importSoalResult) return;

    const errorDetails = importSoalResult.details.filter((d) => d.status === 'invalid' || d.status === 'failed' || d.status === 'duplicate');
    const reportDetails = errorDetails.length > 0 ? errorDetails : importSoalResult.details;

    if (reportDetails.length === 0 && importSoalResult.errors.length === 0) {
      alert('Belum ada data validasi untuk diexport.');
      return;
    }

    const stamp = formatFileStamp();
    const mapelPart = sanitizeFilenamePart(importSoalSubject, 'mapel');
    const kelasPart = sanitizeFilenamePart(importSoalKelas, 'kelas');
    const filenameBase = `laporan-validasi-impor-${mapelPart}-${kelasPart}-${stamp}`;

    const summaryLine = `Mode: ${importSoalResult.mode} | Total: ${importSoalResult.total} | Valid: ${importSoalResult.valid} | Duplikat: ${importSoalResult.duplicate} | Error: ${importSoalResult.invalid} | Siap Simpan: ${importSoalResult.importable} | Tersimpan: ${importSoalResult.imported} | Dilewati: ${importSoalResult.skipped}`;

    if (format === 'csv') {
      const header = [
        'Nomor',
        'Tipe',
        'Poin',
        'Status',
        'Catatan',
        'Cuplikan Soal',
      ];

      const rows = reportDetails.map((detail) => [
        detail.nomor,
        detail.tipe,
        detail.point ?? '',
        detail.status,
        detail.message,
        detail.content,
      ]);

      const csv = [
        header.map((cell) => escapeCsvCell(cell)).join(','),
        ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
      ].join('\n');

      const csvWithSummary = [
        `# Laporan Validasi Impor Soal`,
        `# Mapel: ${importSoalSubject || '-'}`,
        `# Kelas: ${importSoalKelas || '-'}`,
        `# ${summaryLine}`,
        csv,
      ].join('\n');

      const blob = new Blob([csvWithSummary], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${filenameBase}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }

    const textLines = [
      'LAPORAN VALIDASI IMPOR SOAL',
      `Mapel : ${importSoalSubject || '-'}`,
      `Kelas : ${importSoalKelas || '-'}`,
      summaryLine,
      '',
      'DETAIL SOAL',
      ...reportDetails.flatMap((detail, idx) => ([
        `${idx + 1}. Soal #${detail.nomor} [${detail.tipe}] (${detail.point ?? '-'} poin)`,
        `   Status  : ${detail.status}`,
        `   Catatan : ${detail.message || '-'}`,
        `   Soal    : ${detail.content || '-'}`,
        '',
      ])),
    ];

    if (importSoalResult.errors.length > 0) {
      textLines.push('ERROR RINGKAS');
      importSoalResult.errors.slice(0, 100).forEach((err, idx) => {
        textLines.push(`${idx + 1}. ${err}`);
      });
    }

    const blob = new Blob([textLines.join('\n')], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filenameBase}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function requestImportSoal(mode: 'validate' | 'import', file: File) {
    if (!session) return null;
    importSoalAbortRef.current?.abort();
    const controller = new AbortController();
    importSoalAbortRef.current = controller;

    const formData = new FormData();
    formData.append('userID', session.userID);
    formData.append('token', session.token);
    formData.append('subject', importSoalSubject);
    formData.append('kelas', importSoalKelas);
    formData.append('mode', mode);
    formData.append('file', file);
    const res = await fetch('/api/question-bank/import-soal', {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    return await res.json() as Record<string, unknown>;
  }

  function resetImportSoalState(closeModal = false) {
    importSoalAbortRef.current?.abort();
    importSoalAbortRef.current = null;
    setImportSoalResult(null);
    setImportSoalFile(null);
    setImportingSoal(false);
    if (closeModal) setShowImportSoal(false);
    if (importSoalFileRef.current) importSoalFileRef.current.value = '';
  }

  async function handleImportSoal(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    if (!importSoalSubject) { alert('Pilih mata pelajaran terlebih dahulu.'); return; }
    if (!importSoalKelas) { alert('Pilih kelas terlebih dahulu.'); return; }

    const file = e.target.files[0];
    setImportingSoal(true);
    setImportSoalResult(null);
    setImportSoalFile(file);
    try {
      const data = await requestImportSoal('validate', file);
      if (!data) return;
      if (data.success) {
        setImportSoalResult(mapImportSoalResult(data));
      } else {
        alert('Validasi gagal: ' + String(data.message || 'Terjadi kesalahan.'));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      alert('Terjadi kesalahan saat validasi file.');
    } finally {
      importSoalAbortRef.current = null;
      setImportingSoal(false);
      if (importSoalFileRef.current) importSoalFileRef.current.value = '';
    }
  }

  async function handleConfirmImportSoal() {
    if (!session || !importSoalFile) return;
    if (!importSoalSubject) { alert('Pilih mata pelajaran terlebih dahulu.'); return; }
    if (!importSoalKelas) { alert('Pilih kelas terlebih dahulu.'); return; }

    setImportingSoal(true);
    try {
      const data = await requestImportSoal('import', importSoalFile);
      if (!data) return;

      const mapped = mapImportSoalResult(data);
      setImportSoalResult(mapped);
      if (data.success && mapped.imported > 0) {
        loadQuestions(session, filterSubject, filterKelas, filterType);
      } else if (!data.success && !data.mode) {
        alert('Import gagal: ' + String(data.message || 'Terjadi kesalahan.'));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      alert('Terjadi kesalahan saat menyimpan hasil impor.');
    } finally {
      importSoalAbortRef.current = null;
      setImportingSoal(false);
      void fetchImportSoalHistory(session, { page: 1, append: false });
    }
  }

  // Upload gambar soal ke Supabase Storage
  async function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setUploadingImage(true);
    const rawFile = e.target.files[0];
    try {
      const file = await compressImageClientSide(rawFile, 'question');
      const formData = new FormData();
      formData.append('userID', session.userID);
      formData.append('token', session.token);
      formData.append('file', file);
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
    if (allVisibleQuestionsSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        visibleQuestionIds.forEach(id => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds(prev => new Set([...prev, ...visibleQuestionIds]));
    }
  }
  function stripHtml(str: string) {
    return String(str || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function stripOptionPrefixForDisplay(optionHtml: string) {
    let cleaned = String(optionHtml || '');

    const patterns: RegExp[] = [
      // A. ..., A) ..., (A) ...
      /^(\s*)(?:\([A-Za-z]\)|[A-Za-z][\.\):])(?:\s|&nbsp;|\u00A0)*/i,
      // <p>A. ...</p> atau <strong>A.</strong> ...
      /^(\s*(?:<[^>]+>\s*)+)(?:\([A-Za-z]\)|[A-Za-z][\.\):])(?:\s|&nbsp;|\u00A0)*/i,
    ];

    for (const pattern of patterns) {
      const next = cleaned.replace(pattern, '$1');
      if (next !== cleaned) {
        cleaned = next;
        break;
      }
    }

    // Jika masih ada huruf label terpisah via tag di awal, hapus juga.
    cleaned = cleaned
      .replace(/^(\s*)<(strong|b|span|font)[^>]*>\s*(?:\([A-Za-z]\)|[A-Za-z][\.\):])\s*<\/\2>(?:\s|&nbsp;|\u00A0)*/i, '$1')
      .replace(/<(strong|b|span|font)[^>]*>\s*<\/\1>/gi, '');

    return cleaned;
  }
  function normalizeAnswerCompare(raw: unknown): string {
    return stripHtml(String(raw || ''))
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }
  function isOptionCorrectKey(
    optionHtml: string,
    optionIndex: number,
    correctAnswerRaw: unknown,
    questionType: unknown
  ): boolean {
    const rawKeyStr = String(correctAnswerRaw || '').trim();
    if (!rawKeyStr) return false;

    const optRawNorm = normalizeAnswerCompare(optionHtml);
    const optCleanNorm = normalizeAnswerCompare(stripOptionPrefixForDisplay(optionHtml));
    const optLetter = String.fromCharCode(65 + optionIndex).toLowerCase();

    const matchesSingleToken = (tokenRaw: string): boolean => {
      const tokenNorm = normalizeAnswerCompare(tokenRaw);
      if (!tokenNorm) return false;
      const tokenCleanNorm = normalizeAnswerCompare(stripOptionPrefixForDisplay(tokenRaw));
      if (tokenNorm === optLetter || tokenCleanNorm === optLetter) return true;
      if (optRawNorm && (tokenNorm === optRawNorm || tokenCleanNorm === optRawNorm)) return true;
      if (optCleanNorm && (tokenNorm === optCleanNorm || tokenCleanNorm === optCleanNorm)) return true;
      return false;
    };

    if (matchesSingleToken(rawKeyStr)) return true;

    const upperType = String(questionType || '').trim().toUpperCase();
    if (upperType === 'PG_KOMPLEKS' || rawKeyStr.startsWith('[')) {
      try {
        const parsed = JSON.parse(rawKeyStr);
        if (Array.isArray(parsed)) {
          return parsed.some((item) => matchesSingleToken(String(item || '')));
        }
      } catch {
        // fallback split
      }
      const tokens = rawKeyStr
        .split(/[,;\n|]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (tokens.some((token) => matchesSingleToken(token))) return true;
    }

    return false;
  }
  function getQuestionOptions(raw: unknown): unknown[] {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }
  function buildQuestionSignature(q: BankQuestion) {
    const cleanContent = stripHtml(q.content).toLowerCase().replace(/\s+/g, ' ').trim();
    const opt = getQuestionOptions(q.options)
      .map((item) => {
        if (typeof item === 'string') {
          return stripHtml(item).toLowerCase().replace(/\s+/g, ' ').trim();
        }
        return JSON.stringify(item);
      })
      .join('||');
    const normalizedPoint = Number.isFinite(Number(q.point)) ? Number(q.point) : 0;
    return [
      String(q.subject || '').toLowerCase().trim(),
      String(q.type || '').toUpperCase().trim(),
      cleanContent,
      String(q.image_url || '').trim(),
      opt,
      stripHtml(String(q.correct_answer || '')).toLowerCase().replace(/\s+/g, ' ').trim(),
      String(normalizedPoint),
    ].join('||');
  }

  // Download soal sebagai Word per mata pelajaran
  async function downloadSoalWord(mapel: string, soalList: BankQuestion[]) {
    if (!session) return;
    setDownloadingWord(mapel);
    try {
      // Ambil nama user dari session
      const userName = session.username || session.userID || 'Guru';
      const userNip = session.nip || '';
      const shortKegiatan = getJenisUjianShortLabel(activeJenisUjian);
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
          kegiatan: shortKegiatan,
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
      const filename = `soal_akm_${shortKegiatan.toLowerCase()}_${safeMapel}${safeKelas ? '_kelas_' + safeKelas : ''}.docx`;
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

  const filtered = useMemo(() => {
    return questions.filter((q) => {
      if (filterLevel && q.question_level !== filterLevel) return false;
      if (filterDifficulty && q.question_difficulty !== filterDifficulty) return false;
      return true;
    });
  }, [questions, filterLevel, filterDifficulty]);

  const normalizedFilterSubject = filterSubject.trim().toLowerCase();
  const selectedSubjectQuestions = useMemo(() => {
    if (!normalizedFilterSubject) return [];
    const exactMatch = questions.filter(
      (q) => String(q.subject || '').trim().toLowerCase() === normalizedFilterSubject
    );
    return exactMatch.length > 0 ? exactMatch : questions;
  }, [questions, normalizedFilterSubject]);

  const selectedSubjectTotalPoint = useMemo(
    () => selectedSubjectQuestions.reduce((sum, q) => sum + (q.type === 'Esai' ? 0 : (q.point || 0)), 0),
    [selectedSubjectQuestions]
  );
  const isBulkEdit = bulkEditIds.length > 0;
  const isSingleEdit = Boolean(editQ) && !isBulkEdit;
  const bsStatements = useMemo(
    () => form.options.split('\n').map((o) => o.trim()).filter(Boolean),
    [form.options]
  );
  const hasPendingFilterChanges =
    filterSubject !== appliedFilterSubject ||
    filterKelas !== appliedFilterKelas ||
    filterType !== appliedFilterType;

  const {
    groupedByMapel,
    sortedMapelKeys,
    visibleQuestions,
    dedupeAcrossClasses,
    duplicateRowsByMapel,
    totalPoinByMapel,
    targetPoinByMapel,
    totalDuplicateRows,
  } = useMemo(() => {
    // FIX #3: Kelompokkan soal berdasarkan mata pelajaran, urutkan A-Z
    const rawGrouped = filtered.reduce((acc: Record<string, BankQuestion[]>, q) => {
      const mapel = q.subject || 'Lainnya';
      if (!acc[mapel]) acc[mapel] = [];
      acc[mapel].push(q);
      return acc;
    }, {});

    const sortedKeys = Object.keys(rawGrouped).sort();
    const displayGrouped: Record<string, BankQuestion[]> = {};
    const visible: BankQuestion[] = [];
    const duplicates: Record<string, number> = {};
    const totalPoin: Record<string, number> = {};
    const targetPoin: Record<string, number> = {};

    for (const mapel of sortedKeys) {
      const list = rawGrouped[mapel];
      const mapelClasses = Array.from(
        new Set(
          list
            .flatMap((q) => String(q.kelas || '').split(',').map((k) => k.trim()))
            .filter(Boolean)
        )
      );
      const concreteClasses = mapelClasses.filter((k) => !isJenjangClass(k));
      const effectiveClasses = concreteClasses.length > 0 ? concreteClasses : mapelClasses;

      // Jika filter kelas spesifik dipilih (misal 'X-1'), target adalah 100 poin (1 paket ujian).
      // Jika filter semua kelas / jenjang, target dihitung proporsional per jumlah kelas unik (kelasCount * 100).
      const classCount = appliedFilterKelas && !isJenjangClass(appliedFilterKelas) ? 1 : Math.max(1, effectiveClasses.length);
      const computedTarget = classCount * 100;

      // Urutkan soal per kelas agar rapi dan terstruktur saat menampilkan semua kelas
      const sortedList = [...list].sort((a, b) => {
        const classComp = String(a.kelas || '').localeCompare(String(b.kelas || ''), undefined, { numeric: true, sensitivity: 'base' });
        if (classComp !== 0) return classComp;
        return 0;
      });

      displayGrouped[mapel] = sortedList;
      visible.push(...sortedList);
      duplicates[mapel] = 0;
      totalPoin[mapel] = sortedList.reduce((s, q) => s + (q.type === 'Esai' ? 0 : (q.point || 0)), 0);
      targetPoin[mapel] = computedTarget;
    }

    const totalDuplicates = Object.values(duplicates).reduce((s, v) => s + v, 0);
    return {
      groupedByMapel: displayGrouped,
      sortedMapelKeys: sortedKeys,
      visibleQuestions: visible,
      dedupeAcrossClasses: false,
      duplicateRowsByMapel: duplicates,
      totalPoinByMapel: totalPoin,
      targetPoinByMapel: targetPoin,
      totalDuplicateRows: totalDuplicates,
    };
  }, [filtered, appliedFilterKelas]);
  const visibleQuestionIds = useMemo(
    () => visibleQuestions.map(q => q.bank_id).filter(Boolean),
    [visibleQuestions]
  );
  const allVisibleQuestionsSelected =
    visibleQuestionIds.length > 0 && visibleQuestionIds.every(id => selectedIds.has(id));

  const duplicateAnalysis = useMemo(
    () =>
      findDuplicateQuestionGroups(visibleQuestions, {
        mode: duplicateCheckMode,
        ignorePeriod: bankTab === 'ARCHIVE' && duplicateIgnorePeriod,
        defaultJenisUjian: bankTab === 'ACTIVE' ? activeJenisUjian : '',
      }),
    [visibleQuestions, duplicateCheckMode, bankTab, duplicateIgnorePeriod, activeJenisUjian]
  );

  function openDuplicateChecker() {
    const defaultIds = pickDuplicateIdsToDelete(duplicateAnalysis.groups, 'keep-oldest');
    setDuplicateSelectedIds(new Set(defaultIds));
    setShowDuplicateModal(true);
  }

  function handleDuplicateModeChange(nextMode: DuplicateCheckMode) {
    setDuplicateCheckMode(nextMode);
    const nextResult = findDuplicateQuestionGroups(visibleQuestions, {
      mode: nextMode,
      ignorePeriod: bankTab === 'ARCHIVE' && duplicateIgnorePeriod,
      defaultJenisUjian: bankTab === 'ACTIVE' ? activeJenisUjian : '',
    });
    setDuplicateSelectedIds(new Set(pickDuplicateIdsToDelete(nextResult.groups, 'keep-oldest')));
  }

  function handleDuplicateIgnorePeriodChange(nextIgnore: boolean) {
    setDuplicateIgnorePeriod(nextIgnore);
    const nextResult = findDuplicateQuestionGroups(visibleQuestions, {
      mode: duplicateCheckMode,
      ignorePeriod: bankTab === 'ARCHIVE' && nextIgnore,
      defaultJenisUjian: bankTab === 'ACTIVE' ? activeJenisUjian : '',
    });
    setDuplicateSelectedIds(new Set(pickDuplicateIdsToDelete(nextResult.groups, 'keep-oldest')));
  }

  function applyDuplicatePreset(strategy: 'keep-oldest' | 'keep-newest' | 'clear') {
    if (strategy === 'clear') {
      setDuplicateSelectedIds(new Set());
      return;
    }
    const ids = pickDuplicateIdsToDelete(duplicateAnalysis.groups, strategy);
    setDuplicateSelectedIds(new Set(ids));
  }

  function toggleDuplicateItem(bankId: string) {
    setDuplicateSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(bankId)) next.delete(bankId);
      else next.add(bankId);
      return next;
    });
  }

  async function deleteDuplicateQuestions() {
    if (!session || duplicateSelectedIds.size === 0 || deletingDuplicates) return;
    const targetIds = Array.from(duplicateSelectedIds);
    if (
      !confirm(
        `Hapus ${targetIds.length} butir soal ganda yang dipilih secara permanen?\n\nSoal yang tidak dicentang akan tetap dipertahankan.`
      )
    ) {
      return;
    }

    setDeletingDuplicates(true);
    setDuplicateDeleteProgress('');
    let deletedTotal = 0;

    try {
      const CHUNK_SIZE = 50;
      for (let i = 0; i < targetIds.length; i += CHUNK_SIZE) {
        const chunk = targetIds.slice(i, i + CHUNK_SIZE);
        setDuplicateDeleteProgress(`Menghapus ${Math.min(i + chunk.length, targetIds.length)}/${targetIds.length}...`);
        const res = await fetch('/api/question-bank', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userID: session.userID,
            token: session.token,
            bankIds: chunk,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          alert(data.message || 'Sebagian soal ganda gagal dihapus.');
          break;
        }
        deletedTotal += Number(data.deleted ?? chunk.length);
      }

      if (deletedTotal > 0) {
        setExpandedQuestionIds((prev) => {
          const next = new Set(prev);
          targetIds.forEach((id) => next.delete(id));
          return next;
        });
        setSelectedIds((prev) => {
          const next = new Set(prev);
          targetIds.forEach((id) => next.delete(id));
          return next;
        });
        setDuplicateSelectedIds(new Set());
        await loadQuestions(session, filterSubject, filterKelas, filterType);
        alert(`${deletedTotal} butir soal ganda berhasil dihapus.`);
      }
    } catch {
      alert('Terjadi kesalahan jaringan saat menghapus soal ganda.');
    } finally {
      setDeletingDuplicates(false);
      setDuplicateDeleteProgress('');
    }
  }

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
    <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
      {/* Header & Tabs Segaris (Bisa ditutup/buka agar halaman lega) */}
      {showTopPanels && (
        <div className="flex-shrink-0 space-y-1.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-database text-purple-500 text-base sm:text-lg" /> Bank Soal
              </h1>
              <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200/80">
                <button
                  onClick={() => handleTabChange('ACTIVE')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-all ${
                    bankTab === 'ACTIVE'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <i className="fas fa-check-circle text-[10px]" />
                  <span>{activeJenisUjian ? `Aktif (${activeJenisUjian})` : 'Aktif'}</span>
                </button>
                <button
                  onClick={() => handleTabChange('ARCHIVE')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-all ${
                    bankTab === 'ARCHIVE'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <i className="fas fa-box-archive text-[10px]" />
                  <span>Arsip (Periode Lain)</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {bankTab === 'ARCHIVE' && selectedIds.size > 0 && (
                <button
                  onClick={() => void pullFromArchive({
                    bankIds: Array.from(selectedIds),
                    label: `${selectedIds.size} soal arsip terpilih`,
                  })}
                  disabled={pullingArchive}
                  className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-emerald-600 text-white font-semibold text-xs hover:bg-emerald-700 disabled:opacity-50 transition-all cursor-pointer">
                  <i className={`fas ${pullingArchive ? 'fa-spinner fa-spin' : 'fa-file-import'} text-[11px]`} />
                  Tarik ke Periode Aktif ({selectedIds.size})
                </button>
              )}
              {selectedIds.size > 0 && (
                <button
                  onClick={() => openBulkCloneModal()}
                  title="Kloning soal yang ditandai ke kelas lain"
                  className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-purple-600 text-white font-semibold text-xs hover:bg-purple-700 transition-all cursor-pointer">
                  <i className="fas fa-copy text-[11px]" /> Kloning ({selectedIds.size})
                </button>
              )}
              {selectedIds.size > 0 && (
                <button
                  onClick={() => void deleteSelectedQuestions()}
                  disabled={deletingSelected}
                  title="Hapus semua soal yang dipilih/dicentang secara permanen"
                  className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-red-600 text-white font-semibold text-xs hover:bg-red-700 disabled:opacity-50 transition-all cursor-pointer">
                  <i className={`fas ${deletingSelected ? 'fa-spinner fa-spin' : 'fa-trash-alt'} text-[11px]`} />
                  Hapus ({selectedIds.size})
                </button>
              )}
              {selectedIds.size > 1 && (
                <button
                  onClick={openBulkEdit}
                  className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-amber-500 text-white font-semibold text-xs hover:bg-amber-600 transition-all">
                  <i className="fas fa-layer-group text-[11px]" /> Edit Massal ({selectedIds.size})
                </button>
              )}
              {isAdmin && selectedIds.size > 0 && (
                <button onClick={() => {
                  if (session) void reloadExams(session);
                  setShowImport(true);
                }} className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-green-500 text-white font-semibold text-xs hover:bg-green-600 transition-all">
                  <i className="fas fa-file-import text-[11px]" /> Import ({selectedIds.size})
                </button>
              )}
              <a href="/dashboard/bank-soal/progres-pengumpulan-soal"
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-emerald-700 font-semibold text-xs hover:bg-emerald-100 transition-all"
                title="Progres Pengumpulan Soal">
                <i className="fas fa-chart-line text-emerald-600 text-[11px]" /> Progres Soal
              </a>
              <a href="/api/question-bank/template-soal"
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg border border-blue-200 bg-white text-blue-700 font-semibold text-xs hover:bg-blue-50 transition-all"
                title="Download Template Soal Word">
                <i className="fas fa-file-word text-blue-600 text-[11px]" /> Template
              </a>
              <button onClick={() => { resetImportSoalState(false); setShowImportSoal(true); void fetchImportSoalHistory(session, { page: 1, append: false }); }}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-700 font-semibold text-xs hover:bg-blue-100 transition-all">
                <i className="fas fa-file-import text-blue-600 text-[11px]" /> Impor Word
              </button>
              <button onClick={openNew} className="btn-primary h-8 flex items-center gap-1.5 px-3 text-xs">
                <i className="fas fa-plus text-[11px]" /> Tulis Soal
              </button>
            </div>
          </div>

          {bankTab === 'ARCHIVE' && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <i className="fas fa-info-circle text-amber-600 flex-shrink-0" />
                <span>
                  <strong>Mode Arsip (Periode Non-Aktif):</strong> Soal di tab ini berasal dari periode ujian sebelumnya. Tarik/impor ke periode aktif ({activeJenisUjian || 'saat ini'}) untuk menggunakannya kembali sekaligus menyinkronkan ke Administrasi Soal (Kisi-Kisi Soal).
                </span>
              </div>
              {questions.length > 0 && (
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {selectedIds.size > 0 ? (
                    <button
                      type="button"
                      onClick={() => void pullFromArchive({
                        bankIds: Array.from(selectedIds),
                        label: `${selectedIds.size} soal arsip terpilih`,
                      })}
                      disabled={pullingArchive}
                      className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                    >
                      <i className={`fas ${pullingArchive ? 'fa-spinner fa-spin' : 'fa-download'} text-[10px]`} />
                      Tarik {selectedIds.size} Soal Terpilih ke Periode Saat Ini
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void pullFromArchive({
                        bankIds: questions.map((item) => item.bank_id),
                        label: `seluruh ${questions.length} soal arsip yang tampil`,
                      })}
                      disabled={pullingArchive}
                      className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                    >
                      <i className={`fas ${pullingArchive ? 'fa-spinner fa-spin' : 'fa-download'} text-[10px]`} />
                      Tarik Semua Soal Arsip Ini ({questions.length}) ke Periode Saat Ini
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Filter Compact Segaris */}
      {showTopPanels && (
        <div className="dash-card p-2 sm:p-2.5 flex-shrink-0">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
            <select
              value={filterSubject}
              onChange={e => {
                const val = e.target.value;
                setFilterSubject(val);
                if (session) void loadQuestions(session, val, filterKelas, filterType);
              }}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500"
              aria-label="Filter Mata Pelajaran"
            >
              {listMapel.length !== 1 && <option value="">Semua Mapel</option>}
              {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <select
              value={filterKelas}
              onChange={e => {
                const val = e.target.value;
                setFilterKelas(val);
                if (session) void loadQuestions(session, filterSubject, val, filterType);
              }}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500"
              aria-label="Filter Kelas"
            >
              <option value="">Semua Kelas</option>
              {listKelas.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
            <select
              value={filterType}
              onChange={e => {
                const val = e.target.value;
                setFilterType(val);
                if (session) void loadQuestions(session, filterSubject, filterKelas, val);
              }}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500"
              aria-label="Filter Tipe Soal"
            >
              <option value="">Semua Tipe</option>
              {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select value={filterLevel} onChange={e => setFilterLevel(e.target.value)} className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500" aria-label="Filter Level Kognitif">
              <option value="">Semua Level</option>
              <option value="C1">C1 - Mengingat</option>
              <option value="C2">C2 - Memahami</option>
              <option value="C3">C3 - Menerapkan</option>
              <option value="C4">C4 - Menganalisis</option>
              <option value="C5">C5 - Mengevaluasi</option>
              <option value="C6">C6 - Mencipta</option>
            </select>
            <select value={filterDifficulty} onChange={e => setFilterDifficulty(e.target.value)} className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500" aria-label="Filter Kesukaran">
              <option value="">Semua Kesukaran</option>
              <option value="mudah">Mudah</option>
              <option value="sedang">Sedang</option>
              <option value="sulit">Sulit</option>
            </select>
            <button onClick={applyFilter} className="w-full btn-primary h-8 text-xs flex items-center justify-center gap-1.5">
              <i className="fas fa-filter text-[11px]" /> Terapkan Filter
            </button>
          </div>
          {hasPendingFilterChanges && (
            <p className="mt-1.5 text-[11px] text-amber-600">
              <i className="fas fa-info-circle mr-1" />
              Perubahan filter belum diterapkan. Klik <strong>Terapkan Filter</strong> agar sinkron.
            </p>
          )}
        </div>
      )}

      {/* Daftar soal dikelompokkan per mata pelajaran */}
      <div className="dash-card dash-card-table flex-1 flex flex-col min-h-0">
        <div className="flex-shrink-0 px-3 py-2 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2 bg-white/95 z-10">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-1.5 text-xs sm:text-sm">
              <i className="fas fa-database text-purple-500" /> Daftar Soal
              <span className="bg-purple-100 text-purple-700 text-[11px] font-bold px-2 py-0.5 rounded-full">{visibleQuestions.length}</span>
            </h2>

            {/* Tombol Buka/Tutup Panel Atas & Filter (Mode Layar Lega) */}
            <button
              onClick={() => setShowTopPanels(v => !v)}
              className={`text-[11px] px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1 transition-all ${
                showTopPanels
                  ? 'border-indigo-200 bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 ring-1 ring-emerald-300/40'
              }`}
              title={showTopPanels ? 'Tutup panel atas & filter agar daftar soal lebih lega' : 'Buka kembali panel atas dan filter'}
            >
              <i className={`fas ${showTopPanels ? 'fa-compress' : 'fa-expand'} text-[10px]`} />
              <span>{showTopPanels ? 'Layar Lega' : 'Tampilkan Filter'}</span>
            </button>

            {/* Tombol Buka/Tutup Detail Semua Soal */}
            {visibleQuestions.length > 0 && (
              <button
                onClick={toggleExpandAllQuestions}
                className="text-[11px] px-2 py-1 rounded-lg border border-purple-200 text-purple-700 bg-purple-50/60 hover:bg-purple-100 font-semibold flex items-center gap-1 transition-all"
                title="Buka / tutup detail seluruh butir soal"
              >
                <i className={`fas ${expandedQuestionIds.size === visibleQuestions.length && visibleQuestions.length > 0 ? 'fa-compress-arrows-alt' : 'fa-list-ul'} text-[10px]`} />
                <span>{expandedQuestionIds.size === visibleQuestions.length && visibleQuestions.length > 0 ? 'Ringkas' : 'Buka Semua'}</span>
              </button>
            )}

            {visibleQuestions.length > 0 && (
              <button onClick={selectAll} className="text-[11px] px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium">
                {allVisibleQuestionsSelected ? 'Batal Pilih' : 'Pilih Semua'}
              </button>
            )}

            {visibleQuestions.length > 0 && (
              <button
                onClick={openDuplicateChecker}
                className={`text-[11px] px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  duplicateAnalysis.totalExtraCount > 0
                    ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 ring-1 ring-rose-300/40'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                title="Cek dan hapus soal ganda pada daftar soal yang tampil saat ini (Aktif / Arsip)"
              >
                <i className={`fas fa-clone text-[10px] ${duplicateAnalysis.totalExtraCount > 0 ? 'text-rose-600' : 'text-slate-500'}`} />
                <span>Cek Soal Ganda</span>
                {duplicateAnalysis.totalExtraCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                    {duplicateAnalysis.totalExtraCount}
                  </span>
                )}
              </button>
            )}

            {selectedIds.size > 0 ? (
              <>
                <button
                  onClick={() => openBulkCloneModal()}
                  className="text-[11px] px-2.5 py-1 rounded-lg bg-purple-600 text-white hover:bg-purple-700 flex items-center gap-1 font-semibold shadow-2xs cursor-pointer transition-all"
                  title="Kloning seluruh soal yang sedang ditandai ke kelas lain"
                >
                  <i className="fas fa-copy text-[10px]" />
                  Kloning Terpilih ({selectedIds.size})
                </button>
                <button
                  onClick={() => void deleteSelectedQuestions()}
                  disabled={deletingSelected}
                  className="text-[11px] px-2.5 py-1 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 flex items-center gap-1 font-semibold shadow-2xs cursor-pointer transition-all"
                  title="Hapus semua soal yang sedang dipilih/dicentang secara permanen"
                >
                  <i className={`fas ${deletingSelected ? 'fa-spinner fa-spin' : 'fa-trash-alt'} text-[10px]`} />
                  Hapus Terpilih ({selectedIds.size})
                </button>
              </>
            ) : visibleQuestions.length > 0 ? (
              <button
                onClick={() => openBulkCloneModal(visibleQuestions)}
                className="text-[11px] px-2.5 py-1 rounded-lg border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 flex items-center gap-1 font-semibold cursor-pointer transition-all"
                title="Kloning seluruh soal yang sedang tampil ke kelas lain"
              >
                <i className="fas fa-copy text-[10px]" />
                Kloning Semua ({visibleQuestions.length})
              </button>
            ) : null}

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
                className="text-[11px] px-2 py-1 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center gap-1 font-medium"
              >
                <i className={`fas ${collapsedMapel.size === sortedMapelKeys.length ? 'fa-expand-alt' : 'fa-compress-alt'} text-[10px]`} />
                {collapsedMapel.size === sortedMapelKeys.length ? 'Buka Mapel' : 'Tutup Mapel'}
              </button>
            )}

            {!showTopPanels && (
              <button
                onClick={openNew}
                className="btn-primary text-[11px] px-2.5 py-1 flex items-center gap-1 shadow-sm"
              >
                <i className="fas fa-plus" /> Tulis Soal
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {!showTopPanels && (appliedFilterSubject || appliedFilterKelas || appliedFilterType) && (
              <div className="hidden xl:flex items-center gap-1 text-[11px] text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                <i className="fas fa-filter text-[10px] text-slate-400" />
                <span>{[appliedFilterSubject && `Mapel: ${appliedFilterSubject}`, appliedFilterKelas && `Kelas: ${appliedFilterKelas}`, appliedFilterType && `Tipe: ${TYPE_LABELS[appliedFilterType] || appliedFilterType}`].filter(Boolean).join(' | ')}</span>
              </div>
            )}
            <button
              onClick={() => void openSelectedSubjectView()}
              disabled={!filterSubject || loadingSelectedSubjectView}
              className="text-[11px] px-2.5 py-1 rounded-lg border border-blue-200 text-blue-600 hover:bg-blue-50 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1 font-semibold"
              title={filterSubject ? `Lihat seluruh soal mapel ${filterSubject}` : 'Pilih mata pelajaran terlebih dahulu'}
            >
              <i className={`fas ${loadingSelectedSubjectView ? 'fa-circle-notch fa-spin' : 'fa-eye'}`} />
              {loadingSelectedSubjectView ? 'Memuat...' : 'View Mapel'}
            </button>
          </div>
        </div>

        {/* Summary total poin (Bisa buka/tutup seperti dropdown agar hemat ruang) */}
        {!loading && filtered.length > 0 && (
          <div className="flex-shrink-0 border-b border-slate-100 bg-slate-50/70">
            <button
              onClick={() => setShowPoinSummary(v => !v)}
              className="w-full px-3.5 py-2 flex items-center justify-between text-xs text-slate-600 hover:bg-slate-100/90 transition-colors"
              title={showPoinSummary ? 'Tutup ringkasan poin mapel' : 'Buka ringkasan poin mapel'}
            >
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="font-semibold text-slate-700 flex items-center gap-1.5 flex-shrink-0">
                  <i className="fas fa-chart-pie text-emerald-600 text-xs" />
                  Ringkasan Poin Mapel ({sortedMapelKeys.length} Mapel)
                </span>
                {!showPoinSummary && (
                  <div className="hidden sm:flex items-center gap-1.5 flex-wrap">
                    {sortedMapelKeys.slice(0, 3).map(mapel => {
                      const total = totalPoinByMapel[mapel] || 0;
                      const target = targetPoinByMapel[mapel] || 100;
                      const isComplete = total >= target;
                      return (
                        <span
                          key={mapel}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                            isComplete
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                              : 'bg-amber-50 border-amber-300 text-amber-700'
                          }`}
                        >
                          {appliedFilterType === 'Esai' ? `${mapel}: Manual` : `${mapel}: ${total}/${target} ${isComplete ? '✓' : ''}`}
                        </span>
                      );
                    })}
                    {sortedMapelKeys.length > 3 && (
                      <span className="text-[11px] text-slate-400 font-medium">+{sortedMapelKeys.length - 3} lainnya...</span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 font-semibold text-slate-500 flex-shrink-0 ml-2">
                <span>{showPoinSummary ? 'Tutup Ringkasan' : 'Buka Ringkasan'}</span>
                <i className={`fas fa-chevron-${showPoinSummary ? 'up' : 'down'} text-[10px] transition-transform`} />
              </div>
            </button>

            {/* Konten Dropdown saat dibuka */}
            {showPoinSummary && (
              <div className="px-4 py-3 border-t border-slate-200/80 bg-white space-y-2.5">
                <div className="flex items-center gap-2 flex-wrap">
                  {sortedMapelKeys.map(mapel => {
                    const total = totalPoinByMapel[mapel] || 0;
                    const target = targetPoinByMapel[mapel] || 100;
                    const isComplete = total >= target;
                    const isOver = total > target;

                    return (
                      <div key={mapel}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border-2 transition-all
                          ${isComplete
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                            : total >= target * 0.6
                            ? 'bg-amber-50 border-amber-300 text-amber-700'
                            : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
                        <i className={`fas ${isComplete ? (isOver ? 'fa-check-double text-emerald-600' : 'fa-check-circle text-emerald-600') : 'fa-clock text-amber-500'}`} />
                        <span>{mapel}</span>
                        {appliedFilterType === 'Esai' ? (
                          <span className="font-bold text-slate-600">Esai (Nilai Manual)</span>
                        ) : (
                          <>
                            <span className="font-bold">{total} / {target} poin</span>
                            {total === target && <span className="text-emerald-600 font-bold">Lengkap</span>}
                            {isOver && <span className="text-emerald-700 font-bold">Tuntas ({total} Poin)</span>}
                            {total < target && <span className="opacity-80">Kurang {Math.round(target - total)} poin</span>}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="text-[11px] text-slate-500">
                  Target poin adalah 100 poin per kelas hanya untuk 4 tipe soal selain Esai (PG, PG Kompleks, Benar/Salah, Menjodohkan). Soal Esai dikoreksi &amp; dinilai manual tanpa bobot poin.
                </div>
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-12 text-center text-slate-400">
            <i className="fas fa-circle-notch fa-spin text-3xl mb-3 block" />Memuat bank soal...
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-12 text-center text-slate-400">
            <i className="fas fa-database text-5xl mb-3 block opacity-30" />
            <p className="font-medium">Belum ada soal</p>
            <p className="text-sm mt-1">Tambah soal manual, impor soal, atau ubah filter</p>
          </div>
        ) : (
          // Render per mata pelajaran
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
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
                    className={`flex items-center justify-between px-3 py-2 cursor-pointer select-none transition-colors ${color.light} border-b border-slate-100 hover:brightness-95`}
                    onClick={() => toggleCollapseMapel(mapel)}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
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
                      <div className={`w-1 h-4 rounded-full ${color.bg} flex-shrink-0`} />
                      <span className={`font-bold text-xs sm:text-sm ${color.text}`}>{mapel}</span>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${color.bg} text-white`}>
                        {soalList.length} soal
                      </span>
                      {dedupeAcrossClasses && duplicateRowsByMapel[mapel] > 0 && (
                        <span className="text-[11px] text-slate-500">
                          ({duplicateRowsByMapel[mapel]} duplikat digabung)
                        </span>
                      )}
                      {someMapelSelected && (
                        <span className="text-[11px] text-slate-500">
                          ({soalList.filter(q => selectedIds.has(q.bank_id)).length} dipilih)
                        </span>
                      )}
                      {/* Indikator total poin per mapel */}
                      {(() => {
                        const total = totalPoinByMapel[mapel] || 0;
                        const target = targetPoinByMapel[mapel] || 100;
                        const isComplete = total >= target;
                        return (
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full shadow-2xs
                            ${appliedFilterType === 'Esai' ? 'bg-slate-500 text-white' : isComplete ? 'bg-emerald-500 text-white' : total > 0 ? 'bg-amber-500 text-white' : 'bg-slate-400 text-white'}`}>
                            {appliedFilterType === 'Esai' ? 'Manual' : `${total}/${target}p ${isComplete ? '✓' : ''}`}
                          </span>
                        );
                      })()}
                    </div>
                    {/* Tombol Aksi Mapel + chevron */}
                    <div className="flex items-center gap-1.5 flex-shrink-0" onClick={e => e.stopPropagation()}>
                      {bankTab === 'ARCHIVE' && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void pullFromArchive({
                              bankIds: soalList.map((item) => item.bank_id),
                              subject: mapel,
                              label: `${soalList.length} soal arsip mapel ${mapel}`,
                            });
                          }}
                          disabled={pullingArchive}
                          title={`Tarik seluruh soal arsip ${mapel} (${soalList.length} soal) ke periode aktif saat ini`}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-all cursor-pointer shadow-2xs"
                        >
                          <i className={`fas ${pullingArchive ? 'fa-spinner fa-spin' : 'fa-file-import'} text-[10px]`} />
                          <span>Tarik ke Periode Saat Ini ({soalList.length})</span>
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          const selectedInMapel = soalList.filter((item) => selectedIds.has(item.bank_id));
                          openBulkCloneModal(selectedInMapel.length > 0 ? selectedInMapel : soalList);
                        }}
                        title={
                          someMapelSelected
                            ? `Kloning ${soalList.filter((q) => selectedIds.has(q.bank_id)).length} soal terpilih pada mapel ${mapel} ke kelas lain`
                            : `Kloning seluruh ${soalList.length} soal mapel ${mapel} ke kelas lain`
                        }
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-all cursor-pointer"
                      >
                        <i className="fas fa-copy text-[10px]" />
                        <span className="hidden sm:inline">
                          {someMapelSelected
                            ? `Kloning (${soalList.filter((q) => selectedIds.has(q.bank_id)).length})`
                            : `Kloning (${soalList.length})`}
                        </span>
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openSyncPackageModal(mapel);
                        }}
                        title={`Sinkronkan seluruh butir soal dan poin ${mapel} ke kelas lain`}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 transition-all cursor-pointer"
                      >
                        <i className="fas fa-sync-alt text-[10px]" />
                        <span className="hidden sm:inline">Sinkronkan</span>
                      </button>
                      {bankTab === 'ACTIVE' && appliedFilterType !== 'Esai' && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openBalanceModal(mapel);
                          }}
                          title={`Sesuaikan otomatis poin soal non-Esai ${mapel} menjadi tepat 100 poin`}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
                            (totalPoinByMapel[mapel] || 0) !== (targetPoinByMapel[mapel] || 100)
                              ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          <i className="fas fa-balance-scale text-[10px]" />
                          <span className="hidden sm:inline">Pas 100p</span>
                        </button>
                      )}
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          await downloadSoalWord(mapel, soalList);
                        }}
                        disabled={downloadingWord === mapel}
                        title={`Download soal ${mapel} sebagai Word`}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all
                          ${downloadingWord === mapel
                            ? 'border-blue-300 bg-blue-50 text-blue-400 cursor-wait'
                            : `border-${color.border.replace('border-','')} bg-white ${color.text} hover:${color.light}`
                          }`}
                      >
                        {downloadingWord === mapel
                          ? <><i className="fas fa-circle-notch fa-spin" /> Membuat...</>
                          : <><i className="fas fa-file-word text-blue-600" /> <span className="hidden sm:inline">Word</span></>
                        }
                      </button>
                      <i className={`fas fa-chevron-${isCollapsed ? 'down' : 'up'} text-xs ${color.text} transition-transform ml-0.5`} />
                    </div>
                  </div>

                  {/* List soal dalam mapel (collapsible) */}
                  {!isCollapsed && (
                    <div className="divide-y divide-slate-50">
                      {soalList.map((q, idx) => {
                        const isQExpanded = expandedQuestionIds.has(q.bank_id);

                        // Parse opsi jawaban jika soal sedang dibuka
                        let parsedOptions: any[] = [];
                        if (isQExpanded) {
                          if (Array.isArray(q.options)) {
                            parsedOptions = q.options;
                          } else if (typeof q.options === 'string') {
                            try {
                              const parsed = JSON.parse(q.options);
                              if (Array.isArray(parsed)) parsedOptions = parsed;
                              else parsedOptions = q.options.split('\n').filter(Boolean);
                            } catch {
                              parsedOptions = q.options.split('\n').filter(Boolean);
                            }
                          }
                        }

                        return (
                          <div
                            key={q.bank_id}
                            className={`px-3 py-2.5 hover:bg-slate-50/80 transition-all ${
                              selectedIds.has(q.bank_id) ? 'bg-blue-50/70' : isQExpanded ? 'bg-slate-50/60' : ''
                            }`}
                          >
                            <div className="flex items-start gap-2.5">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(q.bank_id)}
                                onChange={() => toggleSelect(q.bank_id)}
                                className="mt-0.5 w-4 h-4 accent-blue-500 cursor-pointer flex-shrink-0"
                              />
                              {/* Nomor urut dalam mapel */}
                              <span className="text-xs font-bold text-slate-400 mt-0.5 flex-shrink-0 w-5">{idx + 1}</span>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                                  <span className={`badge text-[10px] ${TYPE_COLORS[q.type] || 'bg-slate-100 text-slate-600'}`}>
                                    {TYPE_LABELS[q.type] || q.type}
                                  </span>
                                  <span className="text-[11px] text-slate-500 font-medium">Kls {q.kelas}</span>
                                  {q.type === 'Esai' ? (
                                    <span className="text-[11px] text-slate-400 font-semibold bg-slate-100 px-1.5 py-0.5 rounded">
                                      Esai
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-amber-600 font-semibold">{q.point}p</span>
                                  )}
                                  {q.question_level && q.question_level !== '-' && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                                      {q.question_level}
                                    </span>
                                  )}
                                  {q.question_difficulty && q.question_difficulty !== '-' && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-semibold capitalize">
                                      {q.question_difficulty}
                                    </span>
                                  )}
                                  {q.created_by === 'system' && (
                                    <span className="text-[11px] px-1.5 py-0.5 bg-green-50 text-green-600 rounded-full font-semibold">
                                      <i className="fas fa-star text-yellow-400 mr-1" />Referensi
                                    </span>
                                  )}
                                </div>

                                {!isQExpanded ? (
                                  <div
                                    onClick={() => toggleExpandQuestion(q.bank_id)}
                                    className="cursor-pointer group/snippet"
                                    title="Klik untuk buka dan lihat soal secara lengkap"
                                  >
                                    <p className="text-xs sm:text-sm text-slate-700 leading-snug line-clamp-2 group-hover/snippet:text-blue-600 transition-colors">
                                      {stripHtml(q.content)}
                                    </p>
                                  </div>
                                ) : (
                                  <div className="mt-2 space-y-3 pt-1 text-sm">
                                    {/* Isi Soal Lengkap */}
                                    <div
                                      className="p-3.5 bg-white rounded-xl border border-slate-200 text-slate-800 leading-relaxed font-medium shadow-2xs question-content whitespace-pre-line"
                                      dangerouslySetInnerHTML={{ __html: q.content }}
                                    />

                                    {/* Gambar Soal jika ada */}
                                    {q.image_url && (
                                      <div className="max-w-md rounded-xl overflow-hidden border border-slate-200 bg-white p-1 shadow-2xs">
                                        <img
                                          src={q.image_url}
                                          alt="Gambar soal"
                                          className="w-full h-auto object-contain max-h-64 rounded-lg"
                                          loading="lazy"
                                        />
                                      </div>
                                    )}

                                    {/* Pilihan / Kunci Jawaban */}
                                    {parsedOptions.length > 0 && (
                                      <div className="space-y-1.5">
                                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Pilihan &amp; Kunci Jawaban:</p>
                                        {q.type === 'JODOH' ? (
                                          <div className="space-y-1.5">
                                            {(parsedOptions as Array<{ q: string; a: string }>).map((pair, i) => (
                                              <div key={i} className="flex items-center gap-2 text-xs bg-white p-2.5 rounded-lg border border-slate-200">
                                                <span className="font-bold text-slate-500 w-5">{i + 1}.</span>
                                                <span className="flex-1 bg-blue-50 px-2.5 py-1 rounded text-blue-800 font-medium">{pair.q}</span>
                                                <i className="fas fa-arrow-right text-slate-400 text-xs" />
                                                <span className="flex-1 bg-emerald-50 px-2.5 py-1 rounded text-emerald-800 font-medium">{pair.a}</span>
                                              </div>
                                            ))}
                                          </div>
                                        ) : q.type === 'BS' ? (
                                          (() => {
                                            let keyObj: Record<string, string> = {};
                                            try { keyObj = JSON.parse(q.correct_answer); } catch { /* empty */ }
                                            return (
                                              <div className="space-y-1.5">
                                                {parsedOptions.map((stmt, i) => (
                                                  <div key={i} className="flex items-center justify-between p-2.5 bg-white rounded-xl border border-slate-200 text-xs">
                                                    <span className="flex-1 text-slate-700">{stripHtml(String(stmt))}</span>
                                                    <span className={`ml-3 px-2.5 py-0.5 rounded-full font-bold ${
                                                      keyObj[i] === 'Benar'
                                                        ? 'bg-emerald-100 text-emerald-700 border border-emerald-300'
                                                        : 'bg-rose-100 text-rose-700 border border-rose-300'
                                                    }`}>
                                                      {keyObj[i] || '-'}
                                                    </span>
                                                  </div>
                                                ))}
                                              </div>
                                            );
                                          })()
                                        ) : (
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            {parsedOptions.map((opt, i) => {
                                              const optStr = String(opt || '');
                                              const optDisplay = stripOptionPrefixForDisplay(optStr);
                                              const isKey = isOptionCorrectKey(optStr, i, q.correct_answer, q.type);
                                              const letter = String.fromCharCode(65 + i);

                                              return (
                                                <div
                                                  key={i}
                                                  className={`flex items-start gap-2 p-2.5 rounded-xl border text-xs transition-all ${
                                                    isKey
                                                      ? 'border-emerald-400 bg-emerald-50/80 text-emerald-900 font-semibold shadow-2xs ring-1 ring-emerald-300'
                                                      : 'border-slate-200 bg-white text-slate-700'
                                                  }`}
                                                >
                                                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5 ${
                                                    isKey ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                                                  }`}>
                                                    {letter}
                                                  </span>
                                                  <span className="flex-1 leading-relaxed" dangerouslySetInnerHTML={{ __html: optDisplay }} />
                                                  {isKey && (
                                                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded ml-1 flex-shrink-0 flex items-center gap-1">
                                                      <i className="fas fa-check" /> Kunci
                                                    </span>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    {/* Kunci Jawaban untuk Esai / Isian */}
                                    {q.type !== 'BS' && q.type !== 'JODOH' && (!parsedOptions || parsedOptions.length === 0) && q.correct_answer && (
                                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                                        <span className="font-bold">Kunci Jawaban:</span> {q.correct_answer}
                                      </div>
                                    )}

                                    {/* Footer Info & Tombol Aksi Langsung */}
                                    <div className="flex items-center justify-between flex-wrap gap-2 pt-2.5 border-t border-slate-200 text-xs text-slate-500">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span>Mapel: <strong>{q.subject}</strong></span>
                                        <span>•</span>
                                        <span>Kelas: <strong>{q.kelas}</strong></span>
                                        {q.tags && q.tags.length > 0 && (
                                          <>
                                            <span>•</span>
                                            <div className="flex items-center gap-1 flex-wrap">
                                              <i className="fas fa-tag text-slate-400 text-[10px]" />
                                              {q.tags.map((t, tidx) => (
                                                <span key={tidx} className="bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded text-[11px]">{t}</span>
                                              ))}
                                            </div>
                                          </>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2 flex-wrap">
                                        {bankTab === 'ARCHIVE' && (
                                          <button
                                            onClick={() => void pullFromArchive({
                                              bankIds: [q.bank_id],
                                              subject: q.subject,
                                              label: `1 butir soal arsip ${q.subject} (${q.kelas})`,
                                            })}
                                            disabled={pullingArchive}
                                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                                            title="Tarik butir soal arsip ini ke periode aktif saat ini"
                                          >
                                            <i className={`fas ${pullingArchive ? 'fa-spinner fa-spin' : 'fa-file-import'} text-xs`} /> Tarik ke Periode Saat Ini
                                          </button>
                                        )}
                                        <button
                                          onClick={() => openCloneQModal(q)}
                                          className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                                          title="Kloning / Salin butir soal ini ke kelas lain"
                                        >
                                          <i className="fas fa-copy text-xs" /> Kloning ke Kelas Lain
                                        </button>
                                        <button
                                          onClick={() => openEdit(q)}
                                          className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                                          title="Buka form edit untuk soal ini"
                                        >
                                          <i className="fas fa-edit text-xs" /> Edit Soal Ini
                                        </button>
                                        <button
                                          onClick={() => toggleExpandQuestion(q.bank_id)}
                                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 font-medium flex items-center gap-1 transition-all"
                                        >
                                          <i className="fas fa-chevron-up text-xs" /> Tutup
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Action buttons (Right side) */}
                              <div className="flex items-center gap-1 flex-shrink-0">
                                {bankTab === 'ARCHIVE' && (
                                  <button
                                    onClick={() => void pullFromArchive({
                                      bankIds: [q.bank_id],
                                      subject: q.subject,
                                      label: `1 butir soal arsip ${q.subject} (${q.kelas})`,
                                    })}
                                    disabled={pullingArchive}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1 shadow-2xs transition-all cursor-pointer"
                                    title="Tarik butir soal arsip ini ke periode aktif saat ini"
                                  >
                                    <i className={`fas ${pullingArchive ? 'fa-spinner fa-spin' : 'fa-file-import'} text-[10px]`} />
                                    <span className="hidden md:inline">Tarik</span>
                                  </button>
                                )}
                                <button
                                  onClick={() => toggleExpandQuestion(q.bank_id)}
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-all ${
                                    isQExpanded
                                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                      : 'border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                  title={isQExpanded ? 'Tutup tampilan lengkap soal' : 'Buka detail soal, pilihan jawaban & kunci'}
                                >
                                  <i className={`fas ${isQExpanded ? 'fa-chevron-up' : 'fa-chevron-down'} text-[10px]`} />
                                  <span className="hidden sm:inline">{isQExpanded ? 'Tutup' : 'Buka'}</span>
                                </button>
                                <button
                                  onClick={() => openEdit(q)}
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold flex items-center gap-1 shadow-2xs transition-all"
                                  title="Edit butir soal ini"
                                >
                                  <i className="fas fa-edit text-xs" />
                                  <span className="hidden md:inline">Edit</span>
                                </button>
                                <button
                                  onClick={() => openCloneQModal(q)}
                                  className="p-1.5 rounded-lg hover:bg-purple-50 text-purple-600 cursor-pointer"
                                  title="Kloning / Salin Soal ini ke Kelas Lain"
                                >
                                  <i className="fas fa-copy text-xs" />
                                </button>
                                <button onClick={() => setPreviewQ(q)} className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-500" title="Preview Modal">
                                  <i className="fas fa-eye text-xs" />
                                </button>
                                {q.created_by !== 'system' && (
                                  <button onClick={() => deleteQ(q.bank_id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-500" title="Hapus Butir Soal Ini">
                                    <i className="fas fa-trash text-xs" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal tambah/edit soal */}
      {showModal && (
        <ModalBox onClose={() => { setShowModal(false); setBulkEditIds([]); }}>
          <div className="space-y-6 p-5 overflow-y-auto max-h-[88vh]">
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
                  <select
                    value={form.subject}
                    onChange={e => {
                      const nextSubj = e.target.value;
                      setForm(f => {
                        if (session?.role === 'Guru' && !bulkEditIds.length) {
                          const allowed = f.kelasList.filter((k) => canGuruAccessScope(session.kelas || '', nextSubj, k));
                          return { ...f, subject: nextSubj, kelasList: allowed };
                        }
                        return { ...f, subject: nextSubj };
                      });
                    }}
                    className="input-modern"
                  >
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
                    Kelas <span className="text-blue-500 font-normal">{isSingleEdit ? '(bisa tambahkan kelas lain untuk disinkronkan)' : '(bisa pilih lebih dari satu)'}</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={isBulkEdit}
                      onClick={() => setForm(f => ({ ...f, kelasList: [...modalAvailableClasses] }))}
                      className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold disabled:opacity-40 disabled:cursor-not-allowed">
                      Pilih Semua
                    </button>
                    <button
                      type="button"
                      disabled={isBulkEdit}
                      onClick={() => setForm(f => ({ ...f, kelasList: [] }))}
                      className="text-xs px-2 py-1 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200 font-semibold disabled:opacity-40 disabled:cursor-not-allowed">
                      Reset
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  {modalAvailableClasses.map(k => {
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
                {isSingleEdit && editQ && (() => {
                  const qKelas = String(editQ.kelas || '').trim();
                  const isMultiOrJenjang = isJenjangClass(qKelas) || qKelas.includes(',');
                  const jenjang = extractJenjangKelas(qKelas);
                  const relatedClasses = isMultiOrJenjang
                    ? (qKelas.includes(',')
                        ? qKelas.split(',').map((k) => k.trim()).filter(Boolean)
                        : listKelas.filter((k) => extractJenjangKelas(k) === jenjang))
                    : [];

                  if (relatedClasses.length > 1) {
                    return (
                      <div className="mt-3 p-3.5 bg-purple-50/90 border border-purple-200 rounded-xl space-y-2.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-purple-950 flex items-center gap-1.5">
                            <i className="fas fa-code-branch text-purple-600" />
                            Cakupan Kelas untuk Perubahan Soal Ini
                          </label>
                          <span className="text-[11px] bg-purple-200/70 text-purple-800 font-semibold px-2 py-0.5 rounded-full">
                            Terkait {relatedClasses.length} Kelas
                          </span>
                        </div>
                        <p className="text-[11px] text-purple-800 leading-relaxed">
                          Soal ini terdaftar untuk: <strong>{qKelas}</strong> ({relatedClasses.join(', ')}).
                        </p>
                        <div className="space-y-2 pt-1 border-t border-purple-200/60">
                          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="radio"
                              name="bankForkScope"
                              checked={bankForkMode === 'ORIGINAL'}
                              onChange={() => setBankForkMode('ORIGINAL')}
                              className="mt-0.5 text-purple-600 focus:ring-purple-500"
                            />
                            <div>
                              <span className="font-semibold text-slate-800">
                                Perbarui untuk semua kelas terkait ({qKelas})
                              </span>
                              <p className="text-[11px] text-slate-500">
                                Perubahan (termasuk gambar baru) akan berlaku untuk seluruh kelas tersebut.
                              </p>
                            </div>
                          </label>
                          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="radio"
                              name="bankForkScope"
                              checked={bankForkMode === 'FORK'}
                              onChange={() => setBankForkMode('FORK')}
                              className="mt-0.5 text-purple-600 focus:ring-purple-500"
                            />
                            <div className="flex-1">
                              <span className="font-semibold text-purple-900">
                                Pisahkan khusus untuk 1 kelas saja (Pecah Soal)
                              </span>
                              <p className="text-[11px] text-slate-500 mb-1.5">
                                Kelas lain tetap menggunakan butir soal lama tanpa perubahan. Sistem akan membuat butir soal baru khusus kelas yang dipilih.
                              </p>
                              {bankForkMode === 'FORK' && (
                                <div className="mt-1 flex items-center gap-2">
                                  <span className="text-xs font-semibold text-slate-700">Pilih Kelas:</span>
                                  <select
                                    value={bankForkTargetClass}
                                    onChange={(e) => setBankForkTargetClass(e.target.value)}
                                    className="input-modern text-xs py-1 px-2.5 max-w-xs font-semibold"
                                  >
                                    {relatedClasses.map((cls) => (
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
                  }

                  return (
                    <div className="mt-2.5 p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl text-xs text-blue-800 flex items-center gap-2">
                      <i className="fas fa-info-circle text-blue-500" />
                      <span>
                        Soal ini terdaftar khusus untuk <strong>Kelas {form.kelasList[0] || editQ.kelas}</strong>. Perubahan yang disimpan tidak akan memengaruhi soal kelas lain pada jenjang yang sama.
                      </span>
                    </div>
                  );
                })()}
                {form.kelasList.length > 0 && (
                  <p className="text-xs text-blue-600 mt-1.5">
                    <i className="fas fa-info-circle mr-1" />
                    Dipilih: <strong>{form.kelasList.join(', ')}</strong>
                    {form.kelasList.length > 1 && !editQ && <span className="text-slate-400 ml-1">-&gt; disimpan terpisah per kelas</span>}
                    {form.kelasList.length > 1 && editQ && <span className="text-purple-600 font-semibold ml-1">-&gt; perubahan disinkronkan &amp; otomatis menggantikan soal versi lama di kelas tersebut</span>}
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
                  Gambar Soal <span className="text-slate-400 font-normal">(opsional - untuk soal bergambar)</span>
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

              {/* JODOH - UI pasangan dinamis */}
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    Bobot Nilai {form.type === 'Esai' && <span className="text-amber-600 font-normal text-xs">(tanpa bobot nilai)</span>}
                  </label>
                  <input
                    type="number"
                    value={form.type === 'Esai' ? '' : form.point}
                    disabled={form.type === 'Esai'}
                    onChange={e => setForm(f => ({ ...f, point: e.target.value }))}
                    className={`input-modern ${form.type === 'Esai' ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
                    min={1}
                    placeholder={form.type === 'Esai' ? 'Esai: tidak dinilai otomatis' : 'Isi bobot nilai'}
                  />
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
              <button type="button" onClick={() => { setShowModal(false); setBulkEditIds([]); }} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">Batal</button>
              <button type="button" onClick={save} disabled={saving} className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2">
                {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> {isBulkEdit ? 'Simpan Perubahan Massal' : 'Simpan ke Bank'}</>}
              </button>
            </div>
          </div>
        </ModalBox>
      )}

      {/* Modal Kloning Butir Soal ke Kelas Lain */}
      {cloneQModal && (
        <ModalBox onClose={() => { setCloneQModal(null); setCloneBatchList([]); }} maxWidth="max-w-lg">
          {/* Header Modal Tetap */}
          <div className="flex-shrink-0 px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-white">
            <h3 className="text-base font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-copy text-purple-600" />
              {cloneBatchList.length > 1
                ? `Kloning ${cloneBatchList.length} Butir Soal ke Kelas Lain`
                : 'Kloning Butir Soal ke Kelas Lain'}
            </h3>
            <button
              type="button"
              onClick={() => { setCloneQModal(null); setCloneBatchList([]); }}
              className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
            >
              <i className="fas fa-times text-xs" />
            </button>
          </div>

          {/* Body Modal Scrollable */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
            {/* Pilihan Mode Kloning Cepat (1 Soal vs Terpilih vs Seluruh Soal Se-Mapel/Kelas) */}
            {(() => {
              const sameMapelClassList = questions.filter(
                (q) => q.subject === cloneQModal.subject && q.kelas === cloneQModal.kelas
              );
              const selectedList = visibleQuestions.filter((q) => selectedIds.has(q.bank_id));
              if (sameMapelClassList.length <= 1 && selectedList.length <= 1) return null;
              return (
                <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <span className="font-semibold text-slate-600">Cakupan Soal:</span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {selectedList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCloneBatchList(selectedList)}
                        className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                          cloneBatchList.length === selectedList.length
                            ? 'bg-purple-600 text-white shadow-2xs'
                            : 'bg-white border border-slate-200 text-slate-700 hover:border-purple-300'
                        }`}
                      >
                        Soal Ditandai ({selectedList.length})
                      </button>
                    )}
                    {sameMapelClassList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCloneBatchList(sameMapelClassList)}
                        className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                          cloneBatchList.length === sameMapelClassList.length &&
                          cloneBatchList.every((item) => item.subject === cloneQModal.subject && item.kelas === cloneQModal.kelas)
                            ? 'bg-purple-600 text-white shadow-2xs'
                            : 'bg-white border border-slate-200 text-slate-700 hover:border-purple-300'
                        }`}
                      >
                        Semua Soal {cloneQModal.kelas} ({sameMapelClassList.length})
                      </button>
                    )}
                    {cloneBatchList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCloneBatchList([cloneQModal])}
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 font-medium cursor-pointer"
                      >
                        Hanya 1 Soal Ini
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Info Soal Sumber */}
            {cloneBatchList.length > 1 ? (
              <div className="p-3 bg-purple-50/80 border border-purple-200/80 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
                  <span className="font-bold text-purple-950">
                    {Array.from(new Set(cloneBatchList.map((q) => q.subject))).join(', ')}
                  </span>
                  <span className="bg-purple-200/80 text-purple-900 font-bold px-2 py-0.5 rounded-full">
                    Kelas Asal: {Array.from(new Set(cloneBatchList.map((q) => q.kelas))).join(', ')}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap pt-0.5">
                  <span className="text-xs font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                    {cloneBatchList.length} Butir Soal • Total{' '}
                    {cloneBatchList.reduce((sum, q) => sum + (q.type === 'Esai' ? 0 : Number(q.point || 0)), 0)} Poin
                  </span>
                  <span className="text-[11px] text-purple-700 font-medium">
                    ✓ Isi, kunci &amp; poin tiap soal disalin sama persis
                  </span>
                </div>
                <div className="max-h-32 overflow-y-auto space-y-1 bg-white/90 rounded-lg p-2 border border-purple-100">
                  {cloneBatchList.map((item, idx) => (
                    <div key={item.bank_id} className="text-[11px] text-slate-700 flex items-center gap-1.5 truncate">
                      <span className="font-bold text-slate-400 font-mono">#{idx + 1}</span>
                      <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-semibold text-[10px]">
                        {item.type}
                      </span>
                      <span className="text-amber-700 font-semibold text-[10px]">({item.point}p)</span>
                      <span className="truncate">{stripHtml(item.content)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-3 bg-purple-50/80 border border-purple-200/80 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-purple-950">
                    {cloneQModal.subject}
                  </span>
                  <span className="bg-purple-200/80 text-purple-900 font-bold px-2 py-0.5 rounded-full">
                    Kelas Asal: {cloneQModal.kelas}
                  </span>
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="text-xs font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                    {cloneQModal.type === 'Esai' ? 'Tipe: Esai (Tanpa Bobot)' : `Tipe: ${cloneQModal.type} • Bobot: ${cloneQModal.point} Poin`}
                  </span>
                  <span className="text-[11px] text-purple-700 font-medium">
                    ✓ Poin dijamin sama persis di kelas tujuan
                  </span>
                </div>
                <p
                  className="text-xs text-slate-700 line-clamp-3 leading-relaxed"
                  dangerouslySetInnerHTML={{
                    __html:
                      String(cloneQModal.content || '')
                        .replace(/<[^>]*>/g, ' ')
                        .slice(0, 140) + '...',
                  }}
                />
                {cloneQModal.image_url && (
                  <div className="pt-1">
                    <img
                      src={cloneQModal.image_url}
                      alt="Preview"
                      className="max-h-24 rounded-lg border border-purple-200 object-contain bg-white"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Pilihan Kelas Tujuan */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Pilih Kelas Tujuan Kloning:
                </label>
                {(() => {
                  const sourceClasses = Array.from(
                    new Set((cloneBatchList.length > 0 ? cloneBatchList : [cloneQModal]).map((q) => String(q.kelas || '').trim()))
                  );
                  const onlySourceClass = sourceClasses.length === 1 ? sourceClasses[0] : '';
                  const sourceJenjang = extractJenjangKelas(cloneQModal.kelas);
                  const siblingClasses = listKelas.filter(
                    (k) => extractJenjangKelas(k) === sourceJenjang && k !== onlySourceClass
                  );
                  return (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCloneQTargetClasses(siblingClasses.length > 0 ? [...siblingClasses] : [...listKelas])
                        }
                        className="text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-600 font-semibold hover:bg-blue-100"
                      >
                        Pilih Sejenjang
                      </button>
                      <button
                        type="button"
                        onClick={() => setCloneQTargetClasses([])}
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
                  const sourceClasses = Array.from(
                    new Set((cloneBatchList.length > 0 ? cloneBatchList : [cloneQModal]).map((q) => String(q.kelas || '').trim()))
                  );
                  const isCurrent = sourceClasses.length === 1 && k === sourceClasses[0];
                  const isChecked = cloneQTargetClasses.includes(k);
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
                          setCloneQTargetClasses((prev) =>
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

              {cloneQTargetClasses.length > 0 && (
                <p className="text-[11px] text-purple-700 font-medium pt-1">
                  <i className="fas fa-info-circle mr-1" />
                  {cloneBatchList.length > 1 ? `${cloneBatchList.length} soal ini` : 'Soal ini'} akan disalin ke: <strong>{cloneQTargetClasses.join(', ')}</strong>. Jika sebelumnya sudah ada soal dengan teks yang sama di kelas tujuan, soal tersebut akan otomatis diperbarui.
                </p>
              )}
            </div>
          </div>

          {/* Tombol Aksi Sticky Footer (selalu terlihat meski kelas banyak) */}
          <div className="flex-shrink-0 px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex gap-3">
            <button
              type="button"
              onClick={() => { setCloneQModal(null); setCloneBatchList([]); }}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleExecuteCloneQ}
              disabled={cloningQ || cloneQTargetClasses.length === 0}
              className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {cloningQ ? (
                <>
                  <i className="fas fa-circle-notch fa-spin" />
                  <span>Mengkloning...</span>
                </>
              ) : (
                <>
                  <i className="fas fa-copy" />
                  <span>
                    Kloning {cloneBatchList.length > 1 ? `${cloneBatchList.length} Soal ` : ''}ke {cloneQTargetClasses.length} Kelas
                  </span>
                </>
              )}
            </button>
          </div>
        </ModalBox>
      )}

      {/* Modal Sinkronisasi Paket Soal & Poin Antar Kelas */}
      {syncPkgModalSubject && (
        <ModalBox onClose={() => setSyncPkgModalSubject(null)} maxWidth="max-w-lg">
          {/* Header Modal Tetap */}
          <div className="flex-shrink-0 px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-white">
            <h3 className="text-base font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-sync-alt text-purple-600" />
              Sinkronkan Paket Soal Antar Kelas
            </h3>
            <button
              type="button"
              onClick={() => setSyncPkgModalSubject(null)}
              className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
            >
              <i className="fas fa-times text-xs" />
            </button>
          </div>

          {/* Body Modal Scrollable */}
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
            <div className="p-3 bg-purple-50/80 border border-purple-200/80 rounded-xl space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-purple-950">
                  Mata Pelajaran: {syncPkgModalSubject}
                </span>
                <span className="bg-purple-200/80 text-purple-900 font-bold px-2 py-0.5 rounded-full">
                  Sinkronisasi Paket Lengkap
                </span>
              </div>
              <p className="text-[11px] text-purple-800 leading-relaxed">
                Fitur ini akan menyamakan seluruh butir soal dan bobot nilai dari <strong>Kelas Acuan</strong> ke <strong>Kelas Tujuan</strong>. Soal yang belum ada akan otomatis ditambahkan, dan bobot nilai akan disamakan 100% sehingga tidak ada anomali perbedaan total poin.
              </p>
            </div>

            {/* Pilih Kelas Acuan */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Pilih Kelas Acuan (Sumber Soal Terlengkap):
              </label>
              <select
                value={syncPkgSourceClass}
                onChange={(e) => {
                  const newSource = e.target.value;
                  setSyncPkgSourceClass(newSource);
                  const j = extractJenjangKelas(newSource);
                  setSyncPkgTargetClasses(listKelas.filter((k) => k !== newSource && (!j || extractJenjangKelas(k) === j)));
                }}
                className="input-modern text-xs font-semibold py-2"
              >
                {listKelas.map((k) => {
                  const qCount = questions.filter((q) => q.subject === syncPkgModalSubject && q.kelas === k).length;
                  const qPoint = questions
                    .filter((q) => q.subject === syncPkgModalSubject && q.kelas === k)
                    .reduce((s, q) => s + (q.type === 'Esai' ? 0 : Number(q.point || 0)), 0);
                  return (
                    <option key={k} value={k}>
                      Kelas {k} ({qCount} soal - {qPoint} poin)
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Pilih Kelas Tujuan */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Pilih Kelas Tujuan untuk Disinkronkan:
                </label>
                {(() => {
                  const sourceJenjang = extractJenjangKelas(syncPkgSourceClass);
                  const siblingClasses = listKelas.filter(
                    (k) => extractJenjangKelas(k) === sourceJenjang && k !== syncPkgSourceClass
                  );
                  return (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSyncPkgTargetClasses(siblingClasses.length > 0 ? [...siblingClasses] : [...listKelas.filter((k) => k !== syncPkgSourceClass)])
                        }
                        className="text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-600 font-semibold hover:bg-blue-100"
                      >
                        Pilih Sejenjang
                      </button>
                      <button
                        type="button"
                        onClick={() => setSyncPkgTargetClasses([])}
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
                  const isCurrent = k === syncPkgSourceClass;
                  const isChecked = syncPkgTargetClasses.includes(k);
                  const qCount = questions.filter((q) => q.subject === syncPkgModalSubject && q.kelas === k).length;
                  const qPoint = questions
                    .filter((q) => q.subject === syncPkgModalSubject && q.kelas === k)
                    .reduce((s, q) => s + (q.type === 'Esai' ? 0 : Number(q.point || 0)), 0);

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
                          setSyncPkgTargetClasses((prev) =>
                            prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
                          );
                        }}
                      />
                      {isChecked && <i className="fas fa-check text-[10px]" />}
                      Kelas {k} ({qCount} soal - {qPoint}p)
                      {isCurrent && <span className="text-[10px] font-normal">(Acuan)</span>}
                    </label>
                  );
                })}
              </div>

              {syncPkgTargetClasses.length > 0 && (
                <p className="text-[11px] text-purple-700 font-medium pt-1">
                  <i className="fas fa-info-circle mr-1" />
                  Kelas target: <strong>{syncPkgTargetClasses.join(', ')}</strong> akan disamakan sepenuhnya dengan Kelas {syncPkgSourceClass}.
                </p>
              )}
            </div>
          </div>

          {/* Tombol Aksi Sticky Footer */}
          <div className="flex-shrink-0 px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex gap-3">
            <button
              type="button"
              onClick={() => setSyncPkgModalSubject(null)}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleExecuteSyncPackage}
              disabled={syncingPackage || syncPkgTargetClasses.length === 0}
              className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {syncingPackage ? (
                <>
                  <i className="fas fa-circle-notch fa-spin" />
                  <span>Menyinkronkan Paket...</span>
                </>
              ) : (
                <>
                  <i className="fas fa-sync-alt" />
                  <span>Sinkronkan ke {syncPkgTargetClasses.length} Kelas</span>
                </>
              )}
            </button>
          </div>
        </ModalBox>
      )}

      {/* Modal Sesuaikan Poin Otomatis ke 100 */}
      {balanceSubject && (
        <ModalBox maxWidth="640px" onClose={() => { if (!savingBalance) { setBalanceSubject(null); setBalanceKelas(''); } }}>
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 flex-shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center text-lg flex-shrink-0">
                <i className="fas fa-balance-scale" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 text-base">Sesuaikan Poin Otomatis ke 100</h3>
                <p className="text-xs text-slate-500">Mapel: {balanceSubject} (hanya 4 tipe soal selain Esai)</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { if (!savingBalance) { setBalanceSubject(null); setBalanceKelas(''); } }}
              className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
            >
              <i className="fas fa-times" />
            </button>
          </div>

          <div className="p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">1. Pilih Kelas yang Akan Disesuaikan:</label>
              <div className="flex flex-wrap gap-2">
                {balanceClassSummaries.map((item) => {
                  const isSelected = balanceKelas === item.kelas;
                  const isExact = item.totalPoint === 100;
                  return (
                    <button
                      key={item.kelas}
                      type="button"
                      onClick={() => setBalanceKelas(item.kelas)}
                      className={`px-3 py-1.5 rounded-lg border-2 text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                        isSelected
                          ? 'bg-amber-500 border-amber-500 text-white shadow-xs'
                          : isExact
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:border-emerald-300'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-amber-300'
                      }`}
                    >
                      <span>Kelas {item.kelas}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                        isSelected ? 'bg-white/20 text-white' : isExact ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                        {item.totalPoint}/100p
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">2. Strategi Penyesuaian Poin:</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBalanceStrategy('even')}
                  className={`text-left p-3 rounded-xl border-2 transition-all cursor-pointer ${
                    balanceStrategy === 'even'
                      ? 'border-blue-500 bg-blue-50/70'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-800">Merata (Direkomendasikan)</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Menambah/mengurangi poin secara merata ke seluruh soal non-Esai.</p>
                </button>
                <button
                  type="button"
                  onClick={() => setBalanceStrategy('complex_first')}
                  className={`text-left p-3 rounded-xl border-2 transition-all cursor-pointer ${
                    balanceStrategy === 'complex_first'
                      ? 'border-blue-500 bg-blue-50/70'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-800">Prioritas Tipe Kompleks</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Dahulukan PG Kompleks/Menjodohkan saat menambah, atau PG saat mengurangi.</p>
                </button>
              </div>
            </div>

            {balancePlan && (
              <div className="space-y-2.5">
                <div className={`p-3.5 rounded-xl border text-xs ${
                  !balancePlan.possible
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : balancePlan.changes.length === 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}>
                  {!balancePlan.possible ? (
                    <p className="font-semibold"><i className="fas fa-exclamation-triangle mr-1.5" />{balancePlan.reason}</p>
                  ) : balancePlan.changes.length === 0 ? (
                    <p className="font-semibold"><i className="fas fa-check-circle mr-1.5" />Total poin non-Esai kelas {balanceKelas} sudah tepat 100 poin ({balancePlan.nonEssayCount} soal non-Esai{balancePlan.essayCount > 0 ? `, ${balancePlan.essayCount} soal Esai tetap 0 poin` : ''}).</p>
                  ) : (
                    <div className="space-y-1">
                      <p className="font-bold">
                        Preview Kelas {balanceKelas}: {balancePlan.beforeTotal} poin → {balancePlan.afterTotal} poin
                      </p>
                      <p className="text-[11px]">
                        {balancePlan.changes.length} dari {balancePlan.nonEssayCount} soal non-Esai akan disesuaikan.
                        {balancePlan.essayCount > 0 && ` ${balancePlan.essayCount} soal Esai tetap 0 poin (koreksi manual).`}
                      </p>
                    </div>
                  )}
                </div>

                {balancePlan.possible && balancePlan.changes.length > 0 && (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-52 overflow-y-auto bg-white">
                    {balancePlan.changes.map((c, idx) => (
                      <div key={c.bank_id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <span className="font-bold text-slate-400 mr-1.5">#{idx + 1}</span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-1.5">{c.type}</span>
                          <span className="text-slate-600 truncate inline-block align-bottom max-w-[260px]">{c.content || '(Soal bergambar)'}</span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0 font-bold">
                          <span className="text-slate-400 line-through">{c.oldPoint}p</span>
                          <i className="fas fa-arrow-right text-[10px] text-slate-400" />
                          <span className={c.newPoint > c.oldPoint ? 'text-emerald-600' : 'text-amber-600'}>{c.newPoint}p</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex-shrink-0 px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex gap-3">
            <button
              type="button"
              onClick={() => { if (!savingBalance) { setBalanceSubject(null); setBalanceKelas(''); } }}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={handleApplyBalancePoints}
              disabled={savingBalance || !balancePlan || !balancePlan.possible || balancePlan.changes.length === 0}
              className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-md shadow-amber-500/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {savingBalance ? (
                <>
                  <i className="fas fa-circle-notch fa-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <i className="fas fa-check" />
                  <span>Terapkan (100 Poin)</span>
                </>
              )}
            </button>
          </div>
        </ModalBox>
      )}

      {/* Modal import ke ujian */}
      {showImport && isAdmin && (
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
                  {exams.map(e => <option key={e.exam_id} value={e.exam_id}>{e.subject} - {e.kelas}</option>)}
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

      {/* Modal impor soal */}
      {showImportSoal && (
        <ModalBox onClose={() => resetImportSoalState(true)} maxWidth="max-w-md">
          <div className="p-6 overflow-y-auto">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 min-w-0">
                {importSoalResult && (
                  <button
                    type="button"
                    onClick={() => resetImportSoalState(false)}
                    title="Kembali"
                    className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-50 flex items-center justify-center flex-shrink-0"
                  >
                    <i className="fas fa-arrow-left text-xs" />
                  </button>
                )}
                <h3 className="text-lg font-bold text-slate-800 font-heading flex items-center gap-2 truncate">
                  <i className="fas fa-file-word text-blue-600" /> Impor Soal
                </h3>
              </div>
              <button
                type="button"
                onClick={() => resetImportSoalState(true)}
                title="Tutup / Batal"
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center flex-shrink-0"
              >
                <i className="fas fa-times" />
              </button>
            </div>
            <p className="text-slate-500 text-sm mb-4">Upload file Word (.docx), validasi dulu, lalu simpan ke bank soal.</p>

            {!importSoalResult ? (
              <div className="space-y-4">
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 flex items-start gap-2">
                  <i className="fas fa-info-circle text-blue-500 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-blue-700">
                    Belum punya template?{' '}
                    <a href="/api/question-bank/template-soal" className="font-bold underline text-blue-600">Download Template Soal Universal</a>
                    <div className="mt-1">
                      Format baku: <strong>1 - PG</strong> atau <strong>1.</strong>, lalu isi pertanyaan dan opsi.
                    </div>
                    <div className="mt-1">
                      Khusus <strong>PG/KOMPLEKS</strong> wajib isi <strong>5 opsi A, B, C, D, E</strong>.
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Mata Pelajaran</label>
                    <select value={importSoalSubject} onChange={e => setImportSoalSubject(e.target.value)} className="input-modern text-sm">
                      <option value="">-- Pilih Mapel --</option>
                      {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-600 mb-1">Kelas</label>
                    <select value={importSoalKelas} onChange={e => setImportSoalKelas(e.target.value)} className="input-modern text-sm">
                      <option value="">-- Pilih Kelas --</option>
                      {listKelas.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                </div>
                <label className={`flex flex-col items-center justify-center gap-3 p-8 border-2 border-dashed rounded-xl cursor-pointer transition-all ${importingSoal ? 'border-blue-300 bg-blue-50' : 'border-slate-300 hover:border-blue-400 hover:bg-blue-50'}`}>
                  {importingSoal ? (
                    <><i className="fas fa-circle-notch fa-spin text-3xl text-blue-500" /><span className="text-sm font-semibold text-blue-600">Memvalidasi...</span></>
                  ) : (
                    <><i className="fas fa-cloud-upload-alt text-4xl text-slate-300" />
                      <div className="text-center">
                        <p className="text-sm font-semibold text-slate-600">Klik untuk upload file Word</p>
                        <p className="text-xs text-slate-400 mt-1">Format: .docx</p>
                      </div>
                    </>
                  )}
                  <input ref={importSoalFileRef} type="file" accept=".docx" className="hidden" onChange={handleImportSoal} disabled={importingSoal} />
                </label>
                <button onClick={() => resetImportSoalState(true)} className="w-full py-2 text-slate-400 hover:text-slate-600 text-sm">Batal</button>
              </div>
            ) : importSoalResult.mode === 'validate' ? (
              <div className="space-y-4">
                <div className={`p-4 rounded-xl border-2 ${
                  importSoalResult.canImport
                    ? 'bg-green-50 border-green-200'
                    : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-red-50 border-red-200'
                }`}>
                  <div className="flex items-center gap-3 mb-2">
                    <i className={`fas ${
                      importSoalResult.canImport
                        ? 'fa-check-circle text-green-600'
                        : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                          ? 'fa-exclamation-triangle text-amber-600'
                          : 'fa-exclamation-circle text-red-500'
                    } text-3xl`} />
                    <div>
                      <p className={`font-bold ${
                        importSoalResult.canImport
                          ? 'text-green-700'
                          : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}>
                        {importSoalResult.canImport
                          ? 'Validasi Berhasil'
                          : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                            ? 'Semua Soal Duplikat'
                            : 'Validasi Menemukan Error'}
                      </p>
                      <p className="text-xs text-slate-600">
                        Total {importSoalResult.total} soal - Valid {importSoalResult.valid} - Duplikat {importSoalResult.duplicate} - Error {importSoalResult.invalid} - Siap Simpan {importSoalResult.importable}
                      </p>
                    </div>
                  </div>
                  {importSoalResult.details.length > 0 ? (
                    <div className="bg-white rounded-lg p-2 max-h-52 overflow-y-auto space-y-1">
                      {importSoalResult.details.slice(0, 50).map((detail, i) => {
                        const statusInfo = getImportSoalDetailStatus(detail.status);
                        return (
                          <div key={i} className="border border-slate-200 rounded-md p-2">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <p className="text-xs font-semibold text-slate-700">
                                #{detail.nomor} [{detail.tipe}] {detail.tipe === 'Esai' ? 'Manual (Tanpa Bobot)' : detail.point ? `${detail.point} poin` : '-'}
                              </p>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${statusInfo.className}`}>
                                {statusInfo.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 mb-0.5">{detail.content || '-'}</p>
                            <p className="text-[11px] text-slate-500">Catatan: {detail.message || '-'}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : importSoalResult.preview.length > 0 ? (
                    <div className="bg-white rounded-lg p-2 max-h-24 overflow-y-auto space-y-1">
                      {importSoalResult.preview.slice(0, 5).map((p, i) => (
                        <p key={i} className="text-xs text-slate-600">
                          #{p.nomor} [{p.tipe}] {p.tipe === 'Esai' ? 'Manual' : p.point ? `${p.point} poin` : '-'} - {p.content}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => resetImportSoalState(true)}
                    className="py-2.5 px-4 rounded-xl border-2 border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-50 font-semibold text-sm"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => resetImportSoalState(false)}
                    className="py-2.5 px-4 rounded-xl border-2 border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold text-sm flex items-center justify-center gap-1.5"
                  >
                    <i className="fas fa-arrow-left text-xs" /> Kembali
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmImportSoal}
                    disabled={!importSoalResult.canImport || importingSoal}
                    className="flex-1 btn-primary py-2.5 rounded-xl text-sm disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {importingSoal
                      ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>
                      : <><i className="fas fa-save" /> Lanjut Simpan ({importSoalResult.importable})</>}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => downloadImportSoalReport('csv')}
                    className="py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 flex items-center justify-center gap-2"
                  >
                    <i className="fas fa-download" /> Export CSV
                  </button>
                  <button
                    onClick={() => downloadImportSoalReport('txt')}
                    className="py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 flex items-center justify-center gap-2"
                  >
                    <i className="fas fa-file-alt" /> Export TXT
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className={`p-4 rounded-xl border-2 ${
                  importSoalResult.imported > 0
                    ? 'bg-green-50 border-green-200'
                    : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-red-50 border-red-200'
                }`}>
                  <div className="flex items-center gap-3 mb-2">
                    <i className={`fas ${
                      importSoalResult.imported > 0
                        ? 'fa-check-circle text-green-600'
                        : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                          ? 'fa-exclamation-triangle text-amber-600'
                          : 'fa-exclamation-circle text-red-500'
                    } text-3xl`} />
                    <div>
                      <p className={`font-bold ${
                        importSoalResult.imported > 0
                          ? 'text-green-700'
                          : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}>
                        {importSoalResult.imported > 0
                          ? 'Import Berhasil'
                          : importSoalResult.duplicate > 0 && importSoalResult.invalid === 0
                            ? 'Tidak Ada Soal Baru'
                            : 'Import Gagal'}
                      </p>
                      <p className="text-xs text-slate-500">
                        Total {importSoalResult.total} - Validasi Lolos {importSoalResult.valid} - Duplikat {importSoalResult.duplicate} - Siap Simpan {importSoalResult.importable} - Tersimpan {importSoalResult.imported} - Dilewati {importSoalResult.skipped}
                      </p>
                    </div>
                  </div>
                  {importSoalResult.details.length > 0 ? (
                    <div className="bg-white rounded-lg p-2 max-h-52 overflow-y-auto space-y-1">
                      {importSoalResult.details.slice(0, 50).map((detail, i) => {
                        const statusInfo = getImportSoalDetailStatus(detail.status);
                        return (
                          <div key={i} className="border border-slate-200 rounded-md p-2">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <p className="text-xs font-semibold text-slate-700">
                                #{detail.nomor} [{detail.tipe}] {detail.tipe === 'Esai' ? 'Manual (Tanpa Bobot)' : detail.point ? `${detail.point} poin` : '-'}
                              </p>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${statusInfo.className}`}>
                                {statusInfo.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 mb-0.5">{detail.content || '-'}</p>
                            <p className="text-[11px] text-slate-500">Catatan: {detail.message || '-'}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : importSoalResult.errors.length > 0 ? (
                    <div className="bg-white rounded-lg p-2 max-h-24 overflow-y-auto space-y-1">
                      {importSoalResult.errors.slice(0, 8).map((e, i) => <p key={i} className="text-xs text-red-600">- {e}</p>)}
                    </div>
                  ) : null}
                </div>
                <div className="flex gap-3">
                  <button onClick={() => resetImportSoalState(false)} className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold text-sm">Import Lagi</button>
                  <button onClick={() => resetImportSoalState(true)} className="flex-1 btn-primary py-2.5 rounded-xl text-sm">Selesai</button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => downloadImportSoalReport('csv')}
                    className="py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 flex items-center justify-center gap-2"
                  >
                    <i className="fas fa-download" /> Export CSV
                  </button>
                  <button
                    onClick={() => downloadImportSoalReport('txt')}
                    className="py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 flex items-center justify-center gap-2"
                  >
                    <i className="fas fa-file-alt" /> Export TXT
                  </button>
                </div>
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-600">Riwayat batch impor terakhir</p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void fetchImportSoalHistory(session, { page: 1, append: false })}
                    disabled={loadingImportSoalHistory}
                    className="text-[11px] px-2 py-1 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {loadingImportSoalHistory ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Memuat</> : <><i className="fas fa-sync mr-1" /> Muat Ulang</>}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 mb-2">
                <select
                  value={historyFilterSubject}
                  onChange={e => setHistoryFilterSubject(e.target.value)}
                  className="input-modern text-xs py-2"
                >
                  <option value="">Semua mapel</option>
                  {listMapel.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
                <select
                  value={historyFilterKelas}
                  onChange={e => setHistoryFilterKelas(e.target.value)}
                  className="input-modern text-xs py-2"
                >
                  <option value="">Semua kelas</option>
                  {listKelas.map(k => <option key={k} value={k}>{k}</option>)}
                </select>
                <select
                  value={historyFilterStatus}
                  onChange={e => setHistoryFilterStatus(e.target.value as ImportHistoryStatusFilter)}
                  className="input-modern text-xs py-2"
                >
                  <option value="all">Semua status</option>
                  <option value="success">Sukses</option>
                  <option value="no_new_question">Tidak ada soal baru</option>
                  <option value="failed">Gagal</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={historyFilterDateFrom}
                    onChange={e => setHistoryFilterDateFrom(e.target.value)}
                    className="input-modern text-xs py-2"
                    title="Tanggal dari"
                  />
                  <input
                    type="date"
                    value={historyFilterDateTo}
                    onChange={e => setHistoryFilterDateTo(e.target.value)}
                    className="input-modern text-xs py-2"
                    title="Tanggal sampai"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 mb-2">
                <button
                  onClick={() => void fetchImportSoalHistory(session, { page: 1, append: false })}
                  disabled={loadingImportSoalHistory}
                  className="text-[11px] px-2 py-1.5 rounded-lg border border-blue-200 text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                >
                  Terapkan Filter
                </button>
                <button
                  onClick={() => {
                    resetImportHistoryFilter();
                    void fetchImportSoalHistory(session, {
                      page: 1,
                      append: false,
                      filterSubject: '',
                      filterKelas: '',
                      filterStatus: 'all',
                      filterDateFrom: '',
                      filterDateTo: '',
                    });
                  }}
                  disabled={loadingImportSoalHistory}
                  className="text-[11px] px-2 py-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                >
                  Reset Filter
                </button>
              </div>

              {loadingImportSoalHistory ? (
                <div className="text-xs text-slate-400 py-3 text-center">Memuat riwayat impor...</div>
              ) : importSoalHistory.length === 0 ? (
                <div className="text-xs text-slate-400 py-3 text-center">Belum ada riwayat impor.</div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  <p className="text-[10px] text-slate-400 pb-1">
                    Menampilkan {importSoalHistory.length} dari {historyTotal} riwayat
                  </p>
                  {importSoalHistory.map((item) => {
                    const status = getImportHistoryStatusInfo(item.status);
                    return (
                      <div key={item.id} className="border border-slate-200 rounded-lg p-2 bg-white">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <p className="text-[11px] font-semibold text-slate-700">
                            {item.subject} - {item.kelas}
                          </p>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${status.className}`}>
                            {status.label}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 mb-0.5">
                          {formatImportHistoryTime(item.createdAt)} - File: {item.fileName}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Total {item.total} | Valid {item.valid} | Duplikat {item.duplicate} | Error {item.invalid} | Siap {item.importable} | Tersimpan {item.imported}
                        </p>
                      </div>
                    );
                  })}
                  {historyHasMore && (
                    <button
                      onClick={() => void fetchImportSoalHistory(session, { page: historyPage + 1, append: true })}
                      disabled={loadingImportSoalHistory}
                      className="w-full text-[11px] px-2 py-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <i className="fas fa-angle-down mr-1" /> Muat Lagi
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </ModalBox>
      )}
      {showSelectedSubjectView && (
        <ModalBox onClose={() => setShowSelectedSubjectView(false)} maxWidth="max-w-6xl">
          {/* Header */}
          <div className="flex-shrink-0 px-5 py-3.5 border-b border-slate-200 bg-white flex items-center justify-between gap-3 z-10">
            <div className="min-w-0">
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base">
                <i className="fas fa-eye text-blue-500" /> View Seluruh Soal
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {filterSubject ? `${filterSubject} • ${selectedSubjectQuestions.length} soal • ${selectedSubjectTotalPoint} poin` : 'Pilih mata pelajaran terlebih dahulu.'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => {
                  setShowSelectedSubjectView(false);
                  openNew();
                }}
                className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1.5 shadow-sm"
                title="Tambah Butir Soal Baru"
              >
                <i className="fas fa-plus" />
                <span>Tambah Butir Soal</span>
              </button>
              <button
                onClick={() => setShowSelectedSubjectView(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-all cursor-pointer"
                title="Tutup View Soal (Esc)"
              >
                <i className="fas fa-times text-base" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 bg-slate-50/50">
            {selectedSubjectQuestions.length === 0 ? (
              <div className="p-12 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl bg-white">
                <i className="fas fa-folder-open text-4xl mb-3 text-slate-300 block" />
                <p className="text-sm font-semibold text-slate-600">Tidak ada soal pada mata pelajaran ini.</p>
                <p className="text-xs text-slate-400 mt-1 mb-4">Tambahkan butir soal baru atau ubah filter mata pelajaran.</p>
                <button
                  onClick={() => {
                    setShowSelectedSubjectView(false);
                    openNew();
                  }}
                  className="btn-primary text-xs px-4 py-2 inline-flex items-center gap-2"
                >
                  <i className="fas fa-plus" /> Tambah Butir Soal Sekarang
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {selectedSubjectQuestions.map((q, idx) => {
                  const options = getQuestionOptions(q.options);
                  return (
                    <div key={q.bank_id} className="border border-slate-200 rounded-2xl p-4 bg-white shadow-2xs">
                      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-400 font-mono">#{idx + 1}</span>
                          <span className={`badge text-xs ${TYPE_COLORS[q.type] || 'bg-slate-100 text-slate-600'}`}>
                            {TYPE_LABELS[q.type] || q.type}
                          </span>
                          <span className="text-xs text-slate-500 font-medium bg-slate-100 px-2 py-0.5 rounded">Kelas {q.kelas}</span>
                          {q.type === 'Esai' ? (
                            <span className="text-xs text-slate-500 font-semibold bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">Manual (Koreksi Guru)</span>
                          ) : (
                            <span className="text-xs text-amber-600 font-semibold bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded">{q.point} poin</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              setShowSelectedSubjectView(false);
                              openEdit(q);
                            }}
                            className="text-xs px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200 font-semibold flex items-center gap-1 cursor-pointer transition-all"
                            title="Edit butir soal ini"
                          >
                            <i className="fas fa-edit text-xs" /> Edit
                          </button>
                        </div>
                      </div>

                      <div className="text-sm text-slate-700 leading-relaxed p-4 bg-slate-50 rounded-xl question-content whitespace-pre-line" dangerouslySetInnerHTML={{ __html: q.content }} />

                      {q.image_url && (
                        <div className="mt-3 w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                          <img
                            src={q.image_url}
                            alt={`Gambar soal ${idx + 1}`}
                            className="w-full h-auto object-contain max-h-72"
                            loading="lazy"
                          />
                        </div>
                      )}

                      {options.length > 0 && (
                        <div className="space-y-2 mt-3">
                          {q.type === 'JODOH' ? (
                            (options as Array<{ q: unknown; a: unknown }>).map((pair, i) => (
                              <div key={i} className="flex items-center gap-3 text-sm">
                                <span className="flex-1 bg-blue-50 p-2 rounded-lg text-blue-800">{stripHtml(String(pair?.q ?? ''))}</span>
                                <i className="fas fa-arrow-right text-slate-400" />
                                <span className="flex-1 bg-green-50 p-2 rounded-lg text-green-800">{stripHtml(String(pair?.a ?? ''))}</span>
                              </div>
                            ))
                          ) : q.type === 'BS' ? (
                            (() => {
                              const keyObj = parseBSCorrectAnswer(String(q.correct_answer || ''));
                              return (options as unknown[]).map((stmt, i) => (
                                <div key={i} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200 text-sm">
                                  <span className="flex-1 text-slate-700">{stripHtml(String(stmt || ''))}</span>
                                  <span className={`ml-3 font-bold ${keyObj[i] === 'Benar' ? 'text-green-600' : 'text-red-500'}`}>
                                    {keyObj[i] || '-'}
                                  </span>
                                </div>
                              ));
                            })()
                          ) : (
                            (options as unknown[]).map((opt, i) => {
                              const optionHtml = String(opt || '');
                              const optionHtmlDisplay = stripOptionPrefixForDisplay(optionHtml);
                              const isKey = isOptionCorrectKey(optionHtml, i, q.correct_answer, q.type);
                              const letter = String.fromCharCode(65 + i);
                              return (
                                <div key={i} className={`flex items-center gap-3 p-3 rounded-xl border-2 text-sm ${isKey ? 'border-green-400 bg-green-50 font-medium' : 'border-slate-200'}`}>
                                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${isKey ? 'bg-green-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                                    {letter}
                                  </span>
                                  <span className="flex-1" dangerouslySetInnerHTML={{ __html: optionHtmlDisplay }} />
                                  {isKey && <i className="fas fa-check-circle text-green-500 ml-auto flex-shrink-0" />}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}

                      {q.type === 'Esai' && (
                        <div className="mt-3 p-3 bg-amber-50 rounded-xl text-sm text-amber-700 italic">
                          Soal esai - dinilai manual oleh guru
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="flex-shrink-0 px-6 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-700">{selectedSubjectQuestions.length} Butir Soal</span>
              <span>•</span>
              <span className="font-semibold text-amber-600">{selectedSubjectTotalPoint} Total Poin</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setShowSelectedSubjectView(false);
                  openNew();
                }}
                className="btn-primary text-xs px-3.5 py-1.5 flex items-center gap-1.5 shadow-sm"
              >
                <i className="fas fa-plus" />
                <span>Tambah Butir Soal</span>
              </button>
              <button
                onClick={() => setShowSelectedSubjectView(false)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold transition-all cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </ModalBox>
      )}
      {showBlueprint && (
        <ModalBox onClose={() => setShowBlueprint(false)} maxWidth="max-w-6xl">
          <div className="p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                  <i className="fas fa-sliders-h text-indigo-600" /> Blueprint Ujian
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Komposisi otomatis berdasarkan tipe, level kognitif, dan tingkat kesulitan.
                </p>
              </div>
              <button onClick={() => setShowBlueprint(false)} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
                <i className="fas fa-times" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-[11px] text-slate-500">Mapel</p>
                <select
                  value={blueprintSubject}
                  onChange={e => setBlueprintSubject(e.target.value)}
                  className="input-modern text-sm mt-1"
                >
                  <option value="">Pilih Mapel</option>
                  {listMapel.map(mapel => (
                    <option key={mapel} value={mapel}>{mapel}</option>
                  ))}
                </select>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-[11px] text-slate-500">Kelas</p>
                <select
                  value={blueprintKelas}
                  onChange={e => setBlueprintKelas(e.target.value)}
                  className="input-modern text-sm mt-1"
                >
                  <option value="">Pilih Kelas</option>
                  {listKelas.map(kelas => (
                    <option key={kelas} value={kelas}>{kelas}</option>
                  ))}
                </select>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-[11px] text-slate-500">Total Target Soal</p>
                <input
                  type="number"
                  min={1}
                  value={blueprintTotal}
                  onChange={e => setBlueprintTotal(e.target.value)}
                  className="input-modern text-sm mt-1"
                />
              </div>
            </div>

            {!blueprintSubject || !blueprintKelas ? (
              <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-700 text-sm">
                Pilih <strong>Mapel</strong> dan <strong>Kelas</strong> pada form blueprint terlebih dahulu.
              </div>
            ) : null}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                <p className="text-sm font-bold text-slate-700">Komposisi Tipe Soal</p>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <label>PG<input type="number" min={0} value={blueprintTypePG} onChange={e => setBlueprintTypePG(e.target.value)} className="input-modern mt-1" /></label>
                  <label>PG Kompleks<input type="number" min={0} value={blueprintTypePGK} onChange={e => setBlueprintTypePGK(e.target.value)} className="input-modern mt-1" /></label>
                  <label>Benar/Salah<input type="number" min={0} value={blueprintTypeBS} onChange={e => setBlueprintTypeBS(e.target.value)} className="input-modern mt-1" /></label>
                  <label>Menjodohkan<input type="number" min={0} value={blueprintTypeJodoh} onChange={e => setBlueprintTypeJodoh(e.target.value)} className="input-modern mt-1" /></label>
                  <label>Esai<input type="number" min={0} value={blueprintTypeEsai} onChange={e => setBlueprintTypeEsai(e.target.value)} className="input-modern mt-1" /></label>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                <p className="text-sm font-bold text-slate-700">Komposisi Level Kognitif</p>
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <label>C1<input type="number" min={0} value={blueprintLevelC1} onChange={e => setBlueprintLevelC1(e.target.value)} className="input-modern mt-1" /></label>
                  <label>C2<input type="number" min={0} value={blueprintLevelC2} onChange={e => setBlueprintLevelC2(e.target.value)} className="input-modern mt-1" /></label>
                  <label>C3<input type="number" min={0} value={blueprintLevelC3} onChange={e => setBlueprintLevelC3(e.target.value)} className="input-modern mt-1" /></label>
                  <label>C4<input type="number" min={0} value={blueprintLevelC4} onChange={e => setBlueprintLevelC4(e.target.value)} className="input-modern mt-1" /></label>
                  <label>C5<input type="number" min={0} value={blueprintLevelC5} onChange={e => setBlueprintLevelC5(e.target.value)} className="input-modern mt-1" /></label>
                  <label>C6<input type="number" min={0} value={blueprintLevelC6} onChange={e => setBlueprintLevelC6(e.target.value)} className="input-modern mt-1" /></label>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                <p className="text-sm font-bold text-slate-700">Komposisi Kesulitan</p>
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <label>Mudah<input type="number" min={0} value={blueprintDiffMudah} onChange={e => setBlueprintDiffMudah(e.target.value)} className="input-modern mt-1" /></label>
                  <label>Sedang<input type="number" min={0} value={blueprintDiffSedang} onChange={e => setBlueprintDiffSedang(e.target.value)} className="input-modern mt-1" /></label>
                  <label>Sulit<input type="number" min={0} value={blueprintDiffSulit} onChange={e => setBlueprintDiffSulit(e.target.value)} className="input-modern mt-1" /></label>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <button
                onClick={() => void generateBlueprint()}
                disabled={generatingBlueprint || !blueprintSubject || !blueprintKelas}
                className="btn-primary px-5 py-2.5 rounded-xl disabled:opacity-50 flex items-center gap-2"
              >
                <i className={`fas ${generatingBlueprint ? 'fa-circle-notch fa-spin' : 'fa-magic'}`} />
                {generatingBlueprint ? 'Memproses Blueprint...' : 'Generate Blueprint'}
              </button>
              <button
                onClick={saveBlueprintDraft}
                className="px-4 py-2.5 rounded-xl border border-blue-200 text-blue-700 text-sm hover:bg-blue-50 flex items-center gap-2"
              >
                <i className="fas fa-save" />
                Simpan Draft Blueprint
              </button>
              <button
                onClick={() => void saveGeneratedBlueprint()}
                disabled={!blueprintResult?.success}
                className="px-4 py-2.5 rounded-xl border border-emerald-200 text-emerald-700 text-sm hover:bg-emerald-50 disabled:opacity-50 flex items-center gap-2"
              >
                <i className="fas fa-check-circle" />
                Simpan Hasil Generate
              </button>
              <button
                onClick={() => setBlueprintResult(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
              >
                Reset Hasil
              </button>
              {blueprintSavedAt && (
                <span className="text-xs text-slate-500">
                  Draft tersimpan: {formatBlueprintSavedAt(blueprintSavedAt)}
                </span>
              )}
            </div>

            {blueprintResult && (
              <div className={`rounded-xl border p-4 ${blueprintResult.success ? 'border-emerald-200 bg-emerald-50/50' : 'border-red-200 bg-red-50'}`}>
                {!blueprintResult.success ? (
                  <p className="text-sm text-red-700">{blueprintResult.message || 'Blueprint gagal diproses.'}</p>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-semibold text-slate-700">Terpilih:</span>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-bold">
                        {blueprintResult.blueprint?.selectedTotal || 0}/{blueprintResult.blueprint?.requestedTotal || 0}
                      </span>
                      <span className="text-slate-500">Pool tersedia: {blueprintResult.poolSize || 0}</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      <div className="rounded-lg border border-slate-200 p-3 bg-white">
                        <p className="font-bold text-slate-600 mb-1">Terpilih per Tipe</p>
                        {Object.entries(blueprintResult.blueprint?.selectedByType || {}).length === 0 ? (
                          <p className="text-slate-400">-</p>
                        ) : (
                          Object.entries(blueprintResult.blueprint?.selectedByType || {}).map(([key, value]) => (
                            <p key={key} className="text-slate-600">{TYPE_LABELS[key] || key}: <strong>{value}</strong></p>
                          ))
                        )}
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3 bg-white">
                        <p className="font-bold text-slate-600 mb-1">Terpilih per Level</p>
                        {Object.entries(blueprintResult.blueprint?.selectedByLevel || {}).length === 0 ? (
                          <p className="text-slate-400">-</p>
                        ) : (
                          Object.entries(blueprintResult.blueprint?.selectedByLevel || {}).map(([key, value]) => (
                            <p key={key} className="text-slate-600">{key === '-' ? 'Belum ditag' : key}: <strong>{value}</strong></p>
                          ))
                        )}
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3 bg-white">
                        <p className="font-bold text-slate-600 mb-1">Terpilih per Kesulitan</p>
                        {Object.entries(blueprintResult.blueprint?.selectedByDifficulty || {}).length === 0 ? (
                          <p className="text-slate-400">-</p>
                        ) : (
                          Object.entries(blueprintResult.blueprint?.selectedByDifficulty || {}).map(([key, value]) => (
                            <p key={key} className="text-slate-600">{key === '-' ? 'Belum ditag' : key}: <strong>{value}</strong></p>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="text-xs text-amber-700">
                      {Object.keys(blueprintResult.blueprint?.unmetByType || {}).length > 0 && (
                        <p>Kekurangan Tipe: {Object.entries(blueprintResult.blueprint?.unmetByType || {}).map(([k, v]) => `${TYPE_LABELS[k] || k} (${v})`).join(', ')}</p>
                      )}
                      {Object.keys(blueprintResult.blueprint?.unmetByLevel || {}).length > 0 && (
                        <p>Kekurangan Level: {Object.entries(blueprintResult.blueprint?.unmetByLevel || {}).map(([k, v]) => `${k} (${v})`).join(', ')}</p>
                      )}
                      {Object.keys(blueprintResult.blueprint?.unmetByDifficulty || {}).length > 0 && (
                        <p>Kekurangan Kesulitan: {Object.entries(blueprintResult.blueprint?.unmetByDifficulty || {}).map(([k, v]) => `${k} (${v})`).join(', ')}</p>
                      )}
                    </div>

                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 sticky top-0">
                          <tr className="text-left text-slate-600">
                            <th className="px-3 py-2">No</th>
                            <th className="px-3 py-2">Tipe</th>
                            <th className="px-3 py-2">Poin</th>
                            <th className="px-3 py-2">Cuplikan Soal</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(blueprintResult.selectedPreview || []).map((item, idx) => (
                            <tr key={item.bank_id} className="border-t border-slate-100 text-slate-700">
                              <td className="px-3 py-2">{idx + 1}</td>
                              <td className="px-3 py-2">{TYPE_LABELS[item.type] || item.type}</td>
                              <td className="px-3 py-2">{item.point}</td>
                              <td className="px-3 py-2">{stripHtml(item.content).slice(0, 120)}{stripHtml(item.content).length > 120 ? '...' : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </ModalBox>
      )}
      {showAnalysis && (
        <ModalBox onClose={() => setShowAnalysis(false)} maxWidth="max-w-6xl">
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                  <i className="fas fa-chart-line text-fuchsia-600" /> Analitik Butir
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {analysisResult?.exam ? `${analysisResult.exam.subject} - ${analysisResult.exam.kelas}` : 'Pilih ujian lalu jalankan analitik butir.'}
                </p>
              </div>
              <button onClick={() => setShowAnalysis(false)} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
                <i className="fas fa-times" />
              </button>
            </div>

            {isAdmin && (
              <div className="rounded-xl border border-fuchsia-100 bg-fuchsia-50/50 p-3">
                <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-2">
                  <select
                    value={selectedExam}
                    onChange={e => setSelectedExam(e.target.value)}
                    className="input-modern text-sm"
                    title="Pilih ujian untuk analitik butir"
                  >
                    <option value="">Pilih Ujian (Analitik)</option>
                    {exams.map(exam => (
                      <option key={exam.exam_id} value={exam.exam_id}>{exam.subject} - {exam.kelas}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => void loadItemAnalysis()}
                    disabled={!selectedExam || analysisLoading}
                    className="px-4 py-2 rounded-xl border border-fuchsia-200 text-fuchsia-700 bg-white hover:bg-fuchsia-50 text-sm font-semibold disabled:opacity-50"
                  >
                    {analysisLoading ? (
                      <><i className="fas fa-circle-notch fa-spin mr-1" /> Memuat...</>
                    ) : (
                      <><i className="fas fa-chart-line mr-1" /> Tampilkan Analisis</>
                    )}
                  </button>
                  <button
                    onClick={() => { if (session) void reloadExams(session); }}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 bg-white hover:bg-slate-50 text-sm font-semibold"
                  >
                    <i className="fas fa-rotate-right mr-1" /> Muat Ulang Ujian
                  </button>
                </div>
                {exams.length === 0 && (
                  <p className="mt-2 text-xs text-amber-700">
                    Belum ada daftar ujian untuk dianalisis.
                  </p>
                )}
              </div>
            )}

            {analysisLoading ? (
              <div className="py-10 text-center text-slate-400">
                <i className="fas fa-circle-notch fa-spin text-3xl mb-2 block" />
                Memuat analitik butir...
              </div>
            ) : !analysisResult?.success ? (
              <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm">
                {analysisResult?.message || 'Analitik belum tersedia.'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                    <p className="text-xs text-slate-500">Peserta</p>
                    <p className="font-bold text-slate-700">{analysisResult.participants?.total || 0}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                    <p className="text-xs text-slate-500">Kelompok Atas</p>
                    <p className="font-bold text-slate-700">{analysisResult.participants?.upperGroup || 0}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                    <p className="text-xs text-slate-500">Rata-rata p-value</p>
                    <p className="font-bold text-slate-700">{analysisResult.summary?.avgPValue ?? 0}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                    <p className="text-xs text-slate-500">Rata-rata D</p>
                    <p className="font-bold text-slate-700">{analysisResult.summary?.avgDiscrimination ?? 0}</p>
                  </div>
                </div>

                <div className="max-h-[65vh] overflow-y-auto rounded-xl border border-slate-200">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-50 z-10">
                      <tr className="text-left text-slate-600">
                        <th className="px-3 py-2">No</th>
                        <th className="px-3 py-2">Tipe</th>
                        <th className="px-3 py-2">Diisi</th>
                        <th className="px-3 py-2">Benar</th>
                        <th className="px-3 py-2">p-value</th>
                        <th className="px-3 py-2">Kategori</th>
                        <th className="px-3 py-2">D</th>
                        <th className="px-3 py-2">Distraktor</th>
                        <th className="px-3 py-2">Cuplikan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(analysisResult.items || []).map((item) => (
                        <tr key={item.question_id} className="border-t border-slate-100 text-slate-700 align-top">
                          <td className="px-3 py-2">{item.no}</td>
                          <td className="px-3 py-2">{TYPE_LABELS[item.type] || item.type}</td>
                          <td className="px-3 py-2">{item.answeredCount}</td>
                          <td className="px-3 py-2">{item.correctCount}</td>
                          <td className="px-3 py-2">{item.pValue}</td>
                          <td className="px-3 py-2 capitalize">{item.difficultyLabel}</td>
                          <td className="px-3 py-2">{item.discriminationIndex}</td>
                          <td className="px-3 py-2">
                            {item.optionStats && item.optionStats.length > 0 ? (
                              <div className="space-y-0.5">
                                {item.optionStats.map((opt, idx) => (
                                  <div key={`${item.question_id}-${idx}`} className={`text-[11px] ${opt.isCorrect ? 'text-green-700 font-semibold' : 'text-slate-600'}`}>
                                    {stripHtml(opt.option).slice(0, 24)}{stripHtml(opt.option).length > 24 ? '...' : ''}: {opt.selectedCount} ({opt.selectedPct}%)
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2">{stripHtml(item.content).slice(0, 90)}{stripHtml(item.content).length > 90 ? '...' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </ModalBox>
      )}
      {showDuplicateModal && (
        <ModalBox
          onClose={() => {
            if (!deletingDuplicates) setShowDuplicateModal(false);
          }}
          maxWidth="max-w-5xl"
        >
          {/* Header */}
          <div className="flex-shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
            <div>
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base">
                <i className="fas fa-clone text-rose-500" />
                <span>Cek Soal Ganda</span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  {bankTab === 'ARCHIVE'
                    ? 'Mode Arsip'
                    : activeJenisUjian
                    ? `Aktif (${activeJenisUjian})`
                    : 'Mode Aktif'}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Deteksi soal ganda pada {visibleQuestions.length} soal yang tampil saat ini. Centang soal yang ingin dihapus, sisakan yang ingin dipertahankan.
              </p>
            </div>
            <button
              onClick={() => {
                if (!deletingDuplicates) setShowDuplicateModal(false);
              }}
              disabled={deletingDuplicates}
              className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-all cursor-pointer disabled:opacity-50"
              title="Tutup (Esc)"
            >
              <i className="fas fa-times text-base" />
            </button>
          </div>

          {/* Controls & Summary Bar */}
          <div className="flex-shrink-0 px-5 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => handleDuplicateModeChange('exact')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                      duplicateCheckMode === 'exact'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Isi soal, gambar, tipe, dan opsi jawaban harus sama persis"
                  >
                    Sama Persis
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicateModeChange('content')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                      duplicateCheckMode === 'content'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Isi soal, gambar, dan tipe sama (abaikan perbedaan opsi/kunci)"
                  >
                    Isi & Gambar Sama
                  </button>
                </div>

                {bankTab === 'ARCHIVE' && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={duplicateIgnorePeriod}
                      onChange={(e) => handleDuplicateIgnorePeriodChange(e.target.checked)}
                      className="rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                    />
                    <span>Cek Lintas Periode Arsip</span>
                  </label>
                )}
              </div>

              {duplicateAnalysis.totalGroups > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyDuplicatePreset('keep-oldest')}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all cursor-pointer"
                    title="Centang semua duplikat kecuali soal yang pertama kali dibuat"
                  >
                    Sisakan Terlama
                  </button>
                  <button
                    type="button"
                    onClick={() => applyDuplicatePreset('keep-newest')}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all cursor-pointer"
                    title="Centang semua duplikat kecuali soal yang paling baru dibuat"
                  >
                    Sisakan Terbaru
                  </button>
                  <button
                    type="button"
                    onClick={() => applyDuplicatePreset('clear')}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-medium transition-all cursor-pointer"
                  >
                    Batal Pilih
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                <i className="fas fa-layer-group text-indigo-500" />
                <strong>{duplicateAnalysis.totalGroups}</strong> grup soal ganda
              </span>
              <span className="text-slate-300">•</span>
              <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                <i className="fas fa-copy text-amber-500" />
                <strong>{duplicateAnalysis.totalExtraCount}</strong> salinan berlebih
              </span>
              <span className="text-slate-300">•</span>
              <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                <i className="fas fa-trash-alt text-rose-500" />
                <strong>{duplicateSelectedIds.size}</strong> dipilih untuk dihapus
              </span>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 bg-white">
            {duplicateAnalysis.totalGroups === 0 ? (
              <div className="py-12 text-center space-y-2">
                <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto text-xl">
                  <i className="fas fa-check-circle" />
                </div>
                <h4 className="font-bold text-slate-800 text-sm">Tidak Ada Soal Ganda Ditemukan</h4>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Semua butir soal pada tampilan {bankTab === 'ARCHIVE' ? 'Arsip' : 'Aktif'} saat ini sudah unik berdasarkan kriteria{' '}
                  <strong>{duplicateCheckMode === 'exact' ? 'Sama Persis' : 'Isi & Gambar Sama'}</strong>.
                </p>
              </div>
            ) : (
              duplicateAnalysis.groups.map((group, groupIdx) => (
                <div key={group.key} className="rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
                  <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-bold text-slate-700">#{groupIdx + 1}</span>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-700 font-semibold">
                        {group.subject || '-'}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700 font-semibold">
                        Kelas {group.kelas || '-'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md font-semibold ${TYPE_COLORS[group.type] || 'bg-slate-100 text-slate-700'}`}>
                        {TYPE_LABELS[group.type] || group.type}
                      </span>
                      {group.jenisUjian && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-semibold">
                          {group.jenisUjian}
                        </span>
                      )}
                      {group.hasImage && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-700 font-medium">
                          <i className="fas fa-image mr-1" />Bergambar
                        </span>
                      )}
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold">
                      {group.items.length} soal sama
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.items.map((item, itemIdx) => {
                      const isChecked = duplicateSelectedIds.has(item.bank_id);
                      const createdText = item.created_at
                        ? new Date(item.created_at).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '-';
                      const cleanPreview = stripHtml(String(item.content || '')).trim();
                      return (
                        <div
                          key={item.bank_id}
                          onClick={() => toggleDuplicateItem(item.bank_id)}
                          className={`p-3 flex items-start gap-3 transition-colors cursor-pointer ${
                            isChecked ? 'bg-rose-50/70 hover:bg-rose-50' : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleDuplicateItem(item.bank_id)}
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                            aria-label={`Pilih soal ${item.bank_id} untuk dihapus`}
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {isChecked ? (
                                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                                  Akan Dihapus
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold">
                                  Dipertahankan
                                </span>
                              )}
                              {itemIdx === 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                                  Terlama
                                </span>
                              )}
                              {itemIdx === group.items.length - 1 && group.items.length > 1 && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                                  Terbaru
                                </span>
                              )}
                              <span className="font-mono text-slate-500">{item.bank_id}</span>
                              <span className="text-slate-300">•</span>
                              <span className="text-slate-500">
                                <i className="far fa-clock mr-1" />
                                {createdText}
                              </span>
                              {item.jenis_ujian && bankTab === 'ARCHIVE' && duplicateIgnorePeriod && (
                                <>
                                  <span className="text-slate-300">•</span>
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                                    {item.jenis_ujian}
                                  </span>
                                </>
                              )}
                              <span className="text-slate-300">•</span>
                              <span className="text-slate-600 font-medium">{item.point ?? 0} poin</span>
                              {item.correct_answer && (
                                <>
                                  <span className="text-slate-300">•</span>
                                  <span className="text-slate-600">
                                    Kunci: <strong>{String(item.correct_answer).slice(0, 30)}</strong>
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-xs text-slate-700 line-clamp-2 break-words">
                              {cleanPreview || (item.image_url ? '[Soal berbasis gambar]' : '[Soal tanpa teks]')}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewQ(item);
                            }}
                            className="flex-shrink-0 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Lihat detail soal"
                          >
                            <i className="fas fa-eye text-[10px]" />
                            <span className="hidden sm:inline">Preview</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Footer */}
          <div className="flex-shrink-0 px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {duplicateDeleteProgress || 'Pastikan minimal 1 soal per grup tetap tidak dicentang jika masih ingin menyimpannya.'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDuplicateModal(false)}
                disabled={deletingDuplicates}
                className="px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => void deleteDuplicateQuestions()}
                disabled={duplicateSelectedIds.size === 0 || deletingDuplicates}
                className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
              >
                <i className={`fas ${deletingDuplicates ? 'fa-spinner fa-spin' : 'fa-trash-alt'}`} />
                <span>
                  {deletingDuplicates
                    ? duplicateDeleteProgress || 'Menghapus...'
                    : `Hapus ${duplicateSelectedIds.size} Soal Terpilih`}
                </span>
              </button>
            </div>
          </div>
        </ModalBox>
      )}
      {previewQ && (
        <ModalBox onClose={() => setPreviewQ(null)} maxWidth="max-w-xl">
          {/* Header */}
          <div className="flex-shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-white">
            <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base">
              <i className="fas fa-eye text-blue-500" /> Preview Soal
            </h3>
            <button
              onClick={() => setPreviewQ(null)}
              className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-all cursor-pointer"
              title="Tutup (Esc)"
            >
              <i className="fas fa-times text-base" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 bg-white">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`badge ${TYPE_COLORS[previewQ.type]}`}>{TYPE_LABELS[previewQ.type]}</span>
              <span className="text-xs text-slate-500 font-medium bg-slate-100 px-2 py-0.5 rounded">{previewQ.subject} • Kelas {previewQ.kelas}</span>
              {previewQ.type === 'Esai' ? (
                <span className="text-xs text-slate-500 font-semibold bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">Manual (Koreksi Guru)</span>
              ) : (
                <span className="text-xs text-amber-600 font-semibold bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded">{previewQ.point} poin</span>
              )}
            </div>
            <div className="text-sm text-slate-700 leading-relaxed p-4 bg-slate-50 rounded-xl question-content whitespace-pre-line" dangerouslySetInnerHTML={{ __html: previewQ.content }} />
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
                        <span className={`ml-3 font-bold ${keyObj[i] === 'Benar' ? 'text-green-600' : 'text-red-500'}`}>{keyObj[i] || '-'}</span>
                      </div>
                    ));
                  })()
                ) : (
                  (previewQ.options as string[]).map((opt, i) => {
                    const optionHtml = String(opt || '');
                    const optionHtmlDisplay = stripOptionPrefixForDisplay(optionHtml);
                    const isKey = isOptionCorrectKey(optionHtml, i, previewQ.correct_answer, previewQ.type);
                    const letter = String.fromCharCode(65 + i);
                    return (
                      <div key={i} className={`flex items-center gap-3 p-3 rounded-xl border-2 text-sm ${isKey ? 'border-green-400 bg-green-50 font-medium' : 'border-slate-200'}`}>
                        <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${isKey ? 'bg-green-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                          {letter}
                        </span>
                        <span className="flex-1" dangerouslySetInnerHTML={{ __html: optionHtmlDisplay }} />
                        {isKey && <i className="fas fa-check-circle text-green-500 ml-auto flex-shrink-0" />}
                      </div>
                    );
                  })
                )}
              </div>
            )}
            {previewQ.type === 'Esai' && (
              <div className="p-3 bg-amber-50 rounded-xl text-sm text-amber-700 italic">Soal esai - dinilai manual oleh guru</div>
            )}
          </div>

          {/* Footer */}
          <div className="flex-shrink-0 px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
            <button
              onClick={() => {
                const targetQ = previewQ;
                setPreviewQ(null);
                openEdit(targetQ);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
            >
              <i className="fas fa-edit" /> Edit Butir Soal
            </button>
            <button
              onClick={() => setPreviewQ(null)}
              className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold transition-all cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </ModalBox>
      )}
    </div>
  );
}

