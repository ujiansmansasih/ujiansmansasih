'use client';
// src/app/dashboard/analisis-ujian/page.tsx

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { openPrintableReport, PrintReportColumn } from '@/lib/admin-report-print';
import { extractConfigMap, pickNonEmptyString } from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import { createAuthHeaders, isAdminOrKepsekRole } from '@/lib/role-access';
import { sortClassLabels } from '@/lib/class-utils';
import type {
  AnalisisTab,
  DurationAnalysisItem,
  ExamAnalysisResult,
  ViolationAnalysisItem,
} from '@/lib/exam-analysis';
import {
  buildDisplayScoreItems,
  sanitizeScaleOptions,
  type DisplayScoreAnalysisItem,
  type ScoreMode,
} from '@/lib/exam-analysis-utils';

type SortOption =
  | 'desc'
  | 'asc'
  | 'class_desc'
  | 'class_asc'
  | 'name_asc';

const PREDIKAT_BADGE: Record<string, string> = {
  A: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  B: 'bg-blue-50 border-blue-200 text-blue-700',
  C: 'bg-amber-50 border-amber-200 text-amber-700',
  D: 'bg-rose-50 border-rose-200 text-rose-700',
  '-': 'bg-slate-50 border-slate-200 text-slate-500',
};

function formatDurationMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '-';
  const totalSec = Math.round(minutes * 60);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m} mnt ${String(s).padStart(2, '0')} dtk`;
}

export default function AnalisisUjianPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [data, setData] = useState<ExamAnalysisResult | null>(null);
  const [schoolName, setSchoolName] = useState('SMA NEGERI 1 SUMBERASIH');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  // Sub-kategori aktif
  const [activeTab, setActiveTab] = useState<AnalisisTab>('pelanggaran');

  // Filter server-side
  const [filterJenisUjian, setFilterJenisUjian] = useState('');
  const [filterSubject, setFilterSubject] = useState('');

  // Filter & urutan client-side
  const [filterClass, setFilterClass] = useState('');
  const [onlyViolators, setOnlyViolators] = useState(true);
  const [scoreStatusFilter, setScoreStatusFilter] = useState<'' | 'tuntas' | 'belum_tuntas'>('');
  const [includeCurang, setIncludeCurang] = useState(true);
  const [scoreMode, setScoreMode] = useState<ScoreMode>('raw');
  const [targetMinInput, setTargetMinInput] = useState('0');
  const [targetMaxInput, setTargetMaxInput] = useState('100');
  const [sortOrder, setSortOrder] = useState<SortOption>('desc');
  const [search, setSearch] = useState('');
  const [showClassSummary, setShowClassSummary] = useState(false);
  const [selectedViolationUserIds, setSelectedViolationUserIds] = useState<Set<string>>(new Set());
  const [deletingViolations, setDeletingViolations] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadData = useCallback(
    async (s: SessionUser, jenisUjian: string, subject: string) => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams();
        if (jenisUjian) params.set('jenisUjian', jenisUjian);
        if (subject) params.set('subject', subject);
        const queryString = params.toString();

        const [res, cfgData] = await Promise.all([
          fetch(`/api/analisis-ujian${queryString ? `?${queryString}` : ''}`, {
            cache: 'no-store',
            headers: createAuthHeaders(s),
          }),
          fetchAppConfigClient(),
        ]);

        const json = await res.json();
        if (!res.ok) {
          setError(json?.error || 'Gagal memuat data analisis ujian.');
          setData(null);
        } else {
          setData(json as ExamAnalysisResult);
        }

        if (cfgData) {
          const cfgMap = extractConfigMap(cfgData);
          setSchoolName(
            pickNonEmptyString(cfgMap.app_name, 'SMA NEGERI 1 SUMBERASIH').toUpperCase()
          );
        }
      } catch {
        setError('Terjadi kesalahan jaringan saat memuat data analisis ujian.');
        setData(null);
      } finally {
        setLoading(false);
        setSelectedViolationUserIds(new Set());
      }
    },
    []
  );

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (!isAdminOrKepsekRole(s.role)) {
      setError('Akses ditolak. Menu ini khusus Super Admin, Admin, dan Kepala Sekolah.');
      setLoading(false);
      return;
    }
    void loadData(s, '', '');
  }, [loadData]);

  // Set default sort yang paling sesuai saat berpindah tab
  function handleSwitchTab(tab: AnalisisTab) {
    setActiveTab(tab);
    setSelectedViolationUserIds(new Set());
    if (tab === 'nilai') {
      setSortOrder('class_desc');
    } else {
      setSortOrder('desc');
    }
  }

  function handleJenisChange(val: string) {
    setFilterJenisUjian(val);
    if (session) void loadData(session, val, filterSubject);
  }

  function handleSubjectChange(val: string) {
    setFilterSubject(val);
    if (session) void loadData(session, filterJenisUjian, val);
  }

  function handleResetFilters() {
    setFilterClass('');
    setSearch('');
    setOnlyViolators(true);
    setScoreStatusFilter('');
    setIncludeCurang(true);
    setScoreMode('raw');
    setTargetMinInput('0');
    setTargetMaxInput('100');
    setSelectedViolationUserIds(new Set());
    setSortOrder(activeTab === 'nilai' ? 'class_desc' : 'desc');
    if (filterJenisUjian !== '' || filterSubject !== '') {
      setFilterJenisUjian('');
      setFilterSubject('');
      if (session) void loadData(session, '', '');
    }
  }

  // Filter & Sort: Pelanggaran
  const filteredPelanggaran = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const list = data.pelanggaran.filter((item) => {
      if (onlyViolators && item.totalPelanggaran <= 0) return false;
      if (filterClass && item.kelas !== filterClass) return false;
      if (q && !`${item.userId} ${item.nama} ${item.kelas}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortOrder === 'asc') {
        return (
          a.totalPelanggaran - b.totalPelanggaran ||
          a.jumlahKejadian - b.jumlahKejadian ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'class_desc') {
        return (
          a.kelas.localeCompare(b.kelas, 'id') ||
          b.totalPelanggaran - a.totalPelanggaran ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'class_asc') {
        return (
          a.kelas.localeCompare(b.kelas, 'id') ||
          a.totalPelanggaran - b.totalPelanggaran ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'name_asc') {
        return a.nama.localeCompare(b.nama, 'id');
      }
      return (
        b.totalPelanggaran - a.totalPelanggaran ||
        b.jumlahKejadian - a.jumlahKejadian ||
        a.nama.localeCompare(b.nama, 'id')
      );
    });
  }, [data, onlyViolators, filterClass, search, sortOrder]);

  const selectableViolationUserIds = useMemo(
    () => filteredPelanggaran.filter((item) => item.totalPelanggaran > 0).map((item) => item.userId),
    [filteredPelanggaran]
  );

  const selectedVisibleViolationUserIds = useMemo(
    () => selectableViolationUserIds.filter((id) => selectedViolationUserIds.has(id)),
    [selectableViolationUserIds, selectedViolationUserIds]
  );

  const allVisibleViolationsSelected =
    selectableViolationUserIds.length > 0 &&
    selectedVisibleViolationUserIds.length === selectableViolationUserIds.length;

  function toggleSelectViolationUser(userId: string) {
    setSelectedViolationUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  function toggleSelectAllViolations() {
    setSelectedViolationUserIds((prev) => {
      if (allVisibleViolationsSelected) {
        const next = new Set(prev);
        for (const id of selectableViolationUserIds) next.delete(id);
        return next;
      }
      const next = new Set(prev);
      for (const id of selectableViolationUserIds) next.add(id);
      return next;
    });
  }

  async function handleDeleteSelectedViolations() {
    if (!session || selectedVisibleViolationUserIds.length === 0 || deletingViolations) return;
    const scopeParts: string[] = [];
    if (filterJenisUjian) scopeParts.push(`Jenis: ${filterJenisUjian}`);
    if (filterSubject) scopeParts.push(`Mapel: ${filterSubject}`);
    const scopeLabel = scopeParts.length > 0 ? ` (${scopeParts.join(', ')})` : ' (semua ujian sesuai filter)';

    const confirmed = confirm(
      `Hapus data pelanggaran untuk ${selectedVisibleViolationUserIds.length} siswa terpilih${scopeLabel}?\n\n` +
      'Catatan pelanggaran akan dihapus dari Analisis Ujian. Tindakan ini tidak dapat dibatalkan.'
    );
    if (!confirmed) return;

    setDeletingViolations(true);
    setActionFeedback(null);
    try {
      const res = await fetch('/api/analisis-ujian', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...createAuthHeaders(session),
        },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          userIds: selectedVisibleViolationUserIds,
          jenisUjian: filterJenisUjian,
          subject: filterSubject,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setActionFeedback({
          type: 'err',
          text: json.error || json.message || 'Gagal menghapus data pelanggaran.',
        });
        return;
      }
      setActionFeedback({
        type: 'ok',
        text: json.message || 'Data pelanggaran berhasil dihapus.',
      });
      setSelectedViolationUserIds(new Set());
      await loadData(session, filterJenisUjian, filterSubject);
    } catch {
      setActionFeedback({
        type: 'err',
        text: 'Terjadi kesalahan jaringan saat menghapus data pelanggaran.',
      });
    } finally {
      setDeletingViolations(false);
    }
  }

  // Filter & Sort: Durasi
  const filteredDurasi = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const list = data.durasi.filter((item) => {
      if (item.jumlahUjian === 0) return false;
      if (filterClass && item.kelas !== filterClass) return false;
      if (q && !`${item.userId} ${item.nama} ${item.kelas}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const av = a.avgDurationMinutes ?? -1;
      const bv = b.avgDurationMinutes ?? -1;
      if (sortOrder === 'asc') {
        return av - bv || a.nama.localeCompare(b.nama, 'id');
      }
      if (sortOrder === 'class_desc') {
        return (
          a.kelas.localeCompare(b.kelas, 'id') ||
          bv - av ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'class_asc') {
        return (
          a.kelas.localeCompare(b.kelas, 'id') ||
          av - bv ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'name_asc') {
        return a.nama.localeCompare(b.nama, 'id');
      }
      return bv - av || a.nama.localeCompare(b.nama, 'id');
    });
  }, [data, filterClass, search, sortOrder]);

  // Normalisasi / Katrol & Bounds per cohort (sebelum filter ketuntasan & pencarian)
  const safeScale = useMemo(
    () =>
      sanitizeScaleOptions({
        mode: scoreMode,
        targetMin: targetMinInput.trim() === '' ? 0 : Number(targetMinInput),
        targetMax: targetMaxInput.trim() === '' ? 100 : Number(targetMaxInput),
      }),
    [scoreMode, targetMinInput, targetMaxInput]
  );

  const nilaiScalingResult = useMemo(() => {
    if (!data) {
      return {
        bounds: { actualMin: null, actualMax: null },
        items: [] as DisplayScoreAnalysisItem[],
      };
    }
    return buildDisplayScoreItems(data.nilai, {
      filterClass,
      includeCurang,
      scale: safeScale,
    });
  }, [data, filterClass, includeCurang, safeScale]);

  const cohortBounds = nilaiScalingResult.bounds;

  const curangStudentCountInCohort = useMemo(() => {
    if (!data) return 0;
    return data.nilai.filter((item) => {
      if (filterClass && item.kelas !== filterClass) return false;
      return item.curangCount > 0;
    }).length;
  }, [data, filterClass]);

  // Filter & Sort: Rerata Nilai
  const filteredNilai = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = nilaiScalingResult.items.filter((item) => {
      if (scoreStatusFilter === 'tuntas' && (item.avgScore === null || item.avgScore < 75)) {
        return false;
      }
      if (scoreStatusFilter === 'belum_tuntas' && (item.avgScore === null || item.avgScore >= 75)) {
        return false;
      }
      if (q && !`${item.userId} ${item.nama} ${item.kelas}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const av = a.avgScore ?? -1;
      const bv = b.avgScore ?? -1;
      if (sortOrder === 'asc') {
        return (a.avgScore ?? 999) - (b.avgScore ?? 999) || a.nama.localeCompare(b.nama, 'id');
      }
      if (sortOrder === 'class_desc') {
        return (
          a.kelas.localeCompare(b.kelas, 'id') ||
          bv - av ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'class_asc') {
        return (
          a.kelas.localeCompare(b.kelas, 'id') ||
          (a.avgScore ?? 999) - (b.avgScore ?? 999) ||
          a.nama.localeCompare(b.nama, 'id')
        );
      }
      if (sortOrder === 'name_asc') {
        return a.nama.localeCompare(b.nama, 'id');
      }
      return bv - av || a.nama.localeCompare(b.nama, 'id');
    });
  }, [nilaiScalingResult.items, scoreStatusFilter, search, sortOrder]);

  // Statistik per tab
  const stats = useMemo(() => {
    if (activeTab === 'pelanggaran') {
      const totalPelanggaran = filteredPelanggaran.reduce((s, r) => s + r.totalPelanggaran, 0);
      const totalTabSwitch = filteredPelanggaran.reduce((s, r) => s + r.tabSwitchCount, 0);
      const totalOther = filteredPelanggaran.reduce((s, r) => s + r.otherViolationCount, 0);
      return [
        { label: 'Siswa Ditampilkan', value: filteredPelanggaran.length, color: 'text-slate-800' },
        { label: 'Total Pelanggaran', value: totalPelanggaran, color: 'text-rose-600' },
        { label: 'Pindah Tab (Tab Switch)', value: totalTabSwitch, color: 'text-amber-600' },
        { label: 'Pelanggaran Lainnya', value: totalOther, color: 'text-purple-600' },
      ];
    }
    if (activeTab === 'durasi') {
      const valid = filteredDurasi.filter((r) => r.avgDurationMinutes !== null);
      const avgAll =
        valid.length > 0
          ? valid.reduce((s, r) => s + (r.avgDurationMinutes || 0), 0) / valid.length
          : null;
      const minAll =
        valid.length > 0
          ? Math.min(...valid.map((r) => r.avgDurationMinutes || 0))
          : null;
      const maxAll =
        valid.length > 0
          ? Math.max(...valid.map((r) => r.avgDurationMinutes || 0))
          : null;
      return [
        { label: 'Siswa Dianalisis', value: valid.length, color: 'text-slate-800' },
        { label: 'Rata-Rata Durasi', value: formatDurationMinutes(avgAll), color: 'text-blue-600' },
        { label: 'Rata-Rata Tercepat', value: formatDurationMinutes(minAll), color: 'text-emerald-600' },
        { label: 'Rata-Rata Terlama', value: formatDurationMinutes(maxAll), color: 'text-amber-600' },
      ];
    }
    const valid = filteredNilai.filter((r) => r.avgScore !== null);
    const avgAll =
      valid.length > 0
        ? (valid.reduce((s, r) => s + (r.avgScore || 0), 0) / valid.length).toFixed(2)
        : '-';
    const maxAll =
      valid.length > 0 ? Math.max(...valid.map((r) => r.avgScore || 0)).toFixed(2) : '-';
    const tuntasCount = valid.filter((r) => (r.avgScore || 0) >= 75).length;
    return [
      { label: 'Siswa Dianalisis', value: valid.length, color: 'text-slate-800' },
      { label: 'Rerata Keseluruhan', value: avgAll, color: 'text-blue-600' },
      { label: 'Rerata Tertinggi', value: maxAll, color: 'text-emerald-600' },
      { label: 'Siswa Tuntas (≥ 75)', value: `${tuntasCount} / ${valid.length}`, color: 'text-indigo-600' },
    ];
  }, [activeTab, filteredPelanggaran, filteredDurasi, filteredNilai]);

  const classSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        kelas: string;
        studentCount: number;
        totalViolations: number;
        durationSum: number;
        durationCount: number;
        scoreSum: number;
        scoreCount: number;
        tuntasCount: number;
      }
    >();
    const ensure = (rawKelas: string) => {
      const k = String(rawKelas || '').trim() || '-';
      let entry = map.get(k);
      if (!entry) {
        entry = {
          kelas: k,
          studentCount: 0,
          totalViolations: 0,
          durationSum: 0,
          durationCount: 0,
          scoreSum: 0,
          scoreCount: 0,
          tuntasCount: 0,
        };
        map.set(k, entry);
      }
      return entry;
    };

    for (const p of data?.pelanggaran || []) {
      if (filterClass && p.kelas !== filterClass) continue;
      const entry = ensure(p.kelas);
      entry.studentCount += 1;
      entry.totalViolations += Number(p.totalPelanggaran || 0);
    }
    for (const d of data?.durasi || []) {
      if (filterClass && d.kelas !== filterClass) continue;
      if (d.avgDurationMinutes !== null) {
        const entry = ensure(d.kelas);
        entry.durationSum += d.avgDurationMinutes;
        entry.durationCount += 1;
      }
    }
    for (const n of nilaiScalingResult.items) {
      if (filterClass && n.kelas !== filterClass) continue;
      if (n.avgScore !== null) {
        const entry = ensure(n.kelas);
        entry.scoreSum += n.avgScore;
        entry.scoreCount += 1;
        if (n.avgScore >= 75) entry.tuntasCount += 1;
      }
    }

    const sortedKeys = sortClassLabels(Array.from(map.keys()));
    return sortedKeys.map((k) => {
      const e = map.get(k)!;
      const avgScore = e.scoreCount > 0 ? (e.scoreSum / e.scoreCount).toFixed(2) : '-';
      const tuntasPct = e.scoreCount > 0 ? Math.round((e.tuntasCount / e.scoreCount) * 100) : null;
      const avgDuration = e.durationCount > 0 ? e.durationSum / e.durationCount : null;
      return {
        ...e,
        avgScore,
        tuntasPct,
        avgDuration,
      };
    });
  }, [data?.pelanggaran, data?.durasi, nilaiScalingResult.items, filterClass]);

  const currentCount =
    activeTab === 'pelanggaran'
      ? filteredPelanggaran.length
      : activeTab === 'durasi'
        ? filteredDurasi.length
        : filteredNilai.length;

  function buildExportSpec() {
    const sortLabelMap: Record<SortOption, string> = {
      desc: activeTab === 'durasi' ? 'Terlama ke Tercepat' : 'Tertinggi / Terbanyak ke Terendah',
      asc: activeTab === 'durasi' ? 'Tercepat ke Terlama' : 'Terendah / Tersedikit ke Tertinggi',
      class_desc: 'Per Kelas (Tertinggi ke Terendah)',
      class_asc: 'Per Kelas (Terendah ke Tertinggi)',
      name_asc: 'Nama A-Z',
    };
    const filtersSummary = [
      { label: 'Jenis Ujian', value: filterJenisUjian || 'Semua Jenis Ujian' },
      { label: 'Mapel', value: filterSubject || 'Semua Mapel' },
      { label: 'Kelas', value: filterClass || 'Semua Kelas' },
      { label: 'Urutan', value: sortLabelMap[sortOrder] },
      ...(search.trim() ? [{ label: 'Pencarian', value: search.trim() }] : []),
    ];

    if (activeTab === 'pelanggaran') {
      const headers = [
        'No',
        'ID Siswa',
        'Nama Siswa',
        'Kelas',
        'Total Pelanggaran',
        'Jumlah Kejadian',
        'Ujian Melanggar',
        'Tab Switch',
        'Lainnya',
      ];
      const rows = filteredPelanggaran.map((r, i) => [
        i + 1,
        r.userId,
        r.nama,
        r.kelas,
        r.totalPelanggaran,
        r.jumlahKejadian,
        r.jumlahUjianMelanggar,
        r.tabSwitchCount,
        r.otherViolationCount,
      ]);
      return {
        title: 'ANALISIS PELANGGARAN UJIAN SISWA',
        subtitle: 'Rekapitulasi jumlah pelanggaran siswa selama pelaksanaan ujian',
        sheetName: 'Pelanggaran Ujian',
        fileName: 'analisis-pelanggaran-ujian.xlsx',
        filtersSummary,
        headers,
        rows,
      };
    }

    if (activeTab === 'durasi') {
      const headers = [
        'No',
        'ID Siswa',
        'Nama Siswa',
        'Kelas',
        'Ujian Selesai',
        'Rata-Rata Durasi (Menit)',
        'Format Durasi',
        'Tercepat (Menit)',
        'Terlama (Menit)',
        '% Alokasi Waktu',
      ];
      const rows = filteredDurasi.map((r, i) => [
        i + 1,
        r.userId,
        r.nama,
        r.kelas,
        r.jumlahUjian,
        r.avgDurationMinutes ?? '-',
        formatDurationMinutes(r.avgDurationMinutes),
        r.minDurationMinutes ?? '-',
        r.maxDurationMinutes ?? '-',
        r.avgDurationPct !== null ? `${r.avgDurationPct}%` : '-',
      ]);
      return {
        title: 'ANALISIS DURASI PELAKSANAAN UJIAN SISWA',
        subtitle: 'Rata-rata waktu pengerjaan ujian per siswa (ujian berstatus Completed / Curang)',
        sheetName: 'Durasi Ujian',
        fileName: 'analisis-durasi-ujian.xlsx',
        filtersSummary,
        headers,
        rows,
      };
    }

    const isKatrol = safeScale.mode !== 'raw';
    const modeLabel =
      safeScale.mode === 'proportional'
        ? `Katrol Proporsional (Target Max ${safeScale.targetMax})`
        : safeScale.mode === 'linear'
          ? `Katrol Linear (${safeScale.targetMin} - ${safeScale.targetMax})`
          : 'Nilai Murni (Skala 0-100)';
    const nilaiFiltersSummary = [
      ...filtersSummary,
      { label: 'Status Ujian', value: includeCurang ? 'Completed & Curang' : 'Hanya Completed' },
      { label: 'Mode Nilai', value: modeLabel },
      ...(cohortBounds.actualMin !== null && cohortBounds.actualMax !== null
        ? [{ label: 'Min/Max Riil', value: `${cohortBounds.actualMin} - ${cohortBounds.actualMax}` }]
        : []),
    ];

    const headers = [
      'No',
      'ID Siswa',
      'Nama Siswa',
      'Kelas',
      'Ujian Selesai',
      isKatrol ? 'Rata-Rata (Katrol)' : 'Rata-Rata Nilai',
      isKatrol ? 'Nilai Min (Katrol)' : 'Nilai Min (Riil)',
      isKatrol ? 'Nilai Max (Katrol)' : 'Nilai Max (Riil)',
      'Predikat',
    ];
    const rows = filteredNilai.map((r, i) => [
      i + 1,
      r.userId,
      r.nama,
      r.kelas,
      r.jumlahUjian,
      r.avgScore ?? '-',
      r.minScore ?? '-',
      r.maxScore ?? '-',
      r.predikat,
    ]);
    return {
      title: 'ANALISIS RERATA NILAI UJIAN SISWA',
      subtitle: `${
        includeCurang
          ? 'Rata-rata nilai ujian per siswa (ujian berstatus Completed / Curang)'
          : 'Rata-rata nilai ujian per siswa (hanya ujian berstatus Completed)'
      } — ${modeLabel}`,
      sheetName: 'Rerata Nilai Ujian',
      fileName: 'analisis-rerata-nilai-ujian.xlsx',
      filtersSummary: nilaiFiltersSummary,
      headers,
      rows,
    };
  }

  async function handleDownloadExcel() {
    if (!session || currentCount === 0) return;
    setExporting(true);
    try {
      const spec = buildExportSpec();
      const res = await fetch('/api/analisis-ujian/export-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          schoolName,
          ...spec,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        alert(errJson?.error || 'Gagal mengunduh file Excel.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = spec.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('Terjadi kesalahan saat mengunduh file Excel.');
    } finally {
      setExporting(false);
    }
  }

  function handlePrintPdf() {
    const spec = buildExportSpec();
    const statsSummary = stats.map((s) => ({ label: s.label, value: s.value }));
    const jenisLabel = filterJenisUjian || data?.activeJenisUjian || 'UJIAN ONLINE';

    let ok = false;
    if (activeTab === 'pelanggaran') {
      const cols: PrintReportColumn<ViolationAnalysisItem>[] = [
        { header: 'No', align: 'center', width: '32px', render: (_, idx) => String(idx + 1) },
        { header: 'ID Siswa', width: '78px', render: (r) => r.userId },
        { header: 'Nama Siswa', render: (r) => r.nama },
        { header: 'Kelas', align: 'center', width: '90px', render: (r) => r.kelas },
        { header: 'Total Pelanggaran', align: 'center', width: '72px', render: (r) => String(r.totalPelanggaran) },
        { header: 'Kejadian', align: 'center', width: '58px', render: (r) => String(r.jumlahKejadian) },
        { header: 'Ujian', align: 'center', width: '48px', render: (r) => String(r.jumlahUjianMelanggar) },
        { header: 'Tab Switch', align: 'center', width: '64px', render: (r) => String(r.tabSwitchCount) },
        { header: 'Lainnya', align: 'center', width: '54px', render: (r) => String(r.otherViolationCount) },
      ];
      ok = openPrintableReport<ViolationAnalysisItem>({
        title: spec.title,
        subtitle: spec.subtitle,
        schoolName,
        jenisUjian: jenisLabel,
        filtersSummary: spec.filtersSummary,
        statsSummary,
        columns: cols,
        rows: filteredPelanggaran,
        footerNote: 'Gunakan dialog cetak browser untuk mencetak langsung atau memilih "Save as PDF".',
      });
    } else if (activeTab === 'durasi') {
      const cols: PrintReportColumn<DurationAnalysisItem>[] = [
        { header: 'No', align: 'center', width: '32px', render: (_, idx) => String(idx + 1) },
        { header: 'ID Siswa', width: '78px', render: (r) => r.userId },
        { header: 'Nama Siswa', render: (r) => r.nama },
        { header: 'Kelas', align: 'center', width: '90px', render: (r) => r.kelas },
        { header: 'Ujian', align: 'center', width: '48px', render: (r) => String(r.jumlahUjian) },
        { header: 'Rata-Rata Durasi', align: 'center', width: '95px', render: (r) => formatDurationMinutes(r.avgDurationMinutes) },
        { header: 'Tercepat', align: 'center', width: '72px', render: (r) => (r.minDurationMinutes !== null ? `${r.minDurationMinutes} mnt` : '-') },
        { header: 'Terlama', align: 'center', width: '72px', render: (r) => (r.maxDurationMinutes !== null ? `${r.maxDurationMinutes} mnt` : '-') },
        { header: '% Alokasi', align: 'center', width: '60px', render: (r) => (r.avgDurationPct !== null ? `${r.avgDurationPct}%` : '-') },
      ];
      ok = openPrintableReport<DurationAnalysisItem>({
        title: spec.title,
        subtitle: spec.subtitle,
        schoolName,
        jenisUjian: jenisLabel,
        filtersSummary: spec.filtersSummary,
        statsSummary,
        columns: cols,
        rows: filteredDurasi,
        footerNote: 'Gunakan dialog cetak browser untuk mencetak langsung atau memilih "Save as PDF".',
      });
    } else {
      const isKatrol = safeScale.mode !== 'raw';
      const cols: PrintReportColumn<DisplayScoreAnalysisItem>[] = [
        { header: 'No', align: 'center', width: '32px', render: (_, idx) => String(idx + 1) },
        { header: 'ID Siswa', width: '78px', render: (r) => r.userId },
        { header: 'Nama Siswa', render: (r) => r.nama },
        { header: 'Kelas', align: 'center', width: '90px', render: (r) => r.kelas },
        { header: 'Ujian', align: 'center', width: '48px', render: (r) => String(r.jumlahUjian) },
        { header: isKatrol ? 'Rata (Katrol)' : 'Rata-Rata Nilai', align: 'center', width: '75px', render: (r) => (r.avgScore !== null ? String(r.avgScore) : '-') },
        { header: isKatrol ? 'Min (Katrol)' : 'Min (Riil)', align: 'center', width: '54px', render: (r) => (r.minScore !== null ? String(r.minScore) : '-') },
        { header: isKatrol ? 'Max (Katrol)' : 'Max (Riil)', align: 'center', width: '54px', render: (r) => (r.maxScore !== null ? String(r.maxScore) : '-') },
        { header: 'Predikat', align: 'center', width: '56px', render: (r) => r.predikat },
      ];
      ok = openPrintableReport<DisplayScoreAnalysisItem>({
        title: spec.title,
        subtitle: spec.subtitle,
        schoolName,
        jenisUjian: jenisLabel,
        filtersSummary: spec.filtersSummary,
        statsSummary,
        columns: cols,
        rows: filteredNilai,
        footerNote: 'Gunakan dialog cetak browser untuk mencetak langsung atau memilih "Save as PDF".',
      });
    }

    if (!ok) {
      alert('Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan PDF.');
    }
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2.5 fade-in">
      {/* Header */}
      <div className="flex-shrink-0 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-chart-pie text-indigo-600 text-base sm:text-lg" /> Analisis Ujian
          </h1>
          <span className="hidden md:inline text-xs text-slate-400">
            | Pelanggaran Ujian, Durasi Pengerjaan, dan Rerata Nilai Siswa
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {session && (
            <button
              onClick={() => void loadData(session, filterJenisUjian, filterSubject)}
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 font-semibold text-xs transition-all shadow-2xs disabled:opacity-60"
            >
              <i className={`fas fa-sync-alt text-xs ${loading ? 'fa-spin' : ''}`} /> Muat Ulang
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowClassSummary((v) => !v)}
            disabled={loading || classSummaries.length === 0}
            className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-semibold transition-all shadow-2xs disabled:opacity-50 ${
              showClassSummary
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
            title="Tampilkan ringkasan performa dan pelanggaran per kelas"
          >
            <i className="fas fa-school text-xs" /> Ringkasan Per Kelas ({classSummaries.length})
          </button>
          <button
            onClick={() => void handleDownloadExcel()}
            disabled={loading || exporting || currentCount === 0}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 text-white font-semibold text-xs hover:bg-emerald-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
            title="Unduh data saat ini sebagai file Excel (.xlsx)"
          >
            <i className={`fas ${exporting ? 'fa-spinner fa-spin' : 'fa-file-excel'} text-xs`} />{' '}
            Download Excel ({currentCount})
          </button>
          <button
            onClick={handlePrintPdf}
            disabled={loading || currentCount === 0}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
            title="Cetak atau Simpan sebagai PDF"
          >
            <i className="fas fa-print text-xs" /> Save PDF / Print ({currentCount})
          </button>
        </div>
      </div>

      {/* Sub-kategori Tabs */}
      <div className="flex-shrink-0 flex flex-wrap gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200 shadow-2xs">
        <button
          type="button"
          onClick={() => handleSwitchTab('pelanggaran')}
          className={`flex-1 min-w-[150px] inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg text-xs font-bold transition-all ${
            activeTab === 'pelanggaran'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <i className="fas fa-triangle-exclamation" />
          Pelanggaran Ujian
        </button>
        <button
          type="button"
          onClick={() => handleSwitchTab('durasi')}
          className={`flex-1 min-w-[150px] inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg text-xs font-bold transition-all ${
            activeTab === 'durasi'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <i className="fas fa-stopwatch" />
          Durasi Ujian
        </button>
        <button
          type="button"
          onClick={() => handleSwitchTab('nilai')}
          className={`flex-1 min-w-[150px] inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg text-xs font-bold transition-all ${
            activeTab === 'nilai'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <i className="fas fa-award" />
          Rerata Nilai Ujian
        </button>
      </div>

      {/* Ringkasan Statistik */}
      <div className="flex-shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2">
        {stats.map((st) => (
          <div
            key={st.label}
            className="bg-white rounded-xl border border-slate-200 px-3 py-2 shadow-2xs"
          >
            <div className="text-[11px] font-semibold text-slate-500">{st.label}</div>
            <div className={`text-base sm:text-lg font-bold mt-0.5 ${st.color}`}>{st.value}</div>
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex-shrink-0 bg-white rounded-xl border border-slate-200 p-2.5 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Jenis Ujian
            </label>
            <select
              value={filterJenisUjian}
              onChange={(e) => handleJenisChange(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">Semua Jenis Ujian</option>
              {(data?.jenisUjianList || []).map((ju) => (
                <option key={ju} value={ju}>
                  {ju}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Mata Pelajaran
            </label>
            <select
              value={filterSubject}
              onChange={(e) => handleSubjectChange(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">Semua Mapel</option>
              {(data?.subjects || []).map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Kelas</label>
            <select
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">Semua Kelas</option>
              {(data?.classes || []).map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Urutkan</label>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as SortOption)}
              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {activeTab === 'pelanggaran' && (
                <>
                  <option value="desc">Terbanyak ke Tersedikit</option>
                  <option value="asc">Tersedikit ke Terbanyak</option>
                  <option value="class_desc">Per Kelas (Terbanyak → Tersedikit)</option>
                  <option value="class_asc">Per Kelas (Tersedikit → Terbanyak)</option>
                  <option value="name_asc">Nama Siswa (A-Z)</option>
                </>
              )}
              {activeTab === 'durasi' && (
                <>
                  <option value="desc">Terlama ke Tercepat</option>
                  <option value="asc">Tercepat ke Terlama</option>
                  <option value="class_desc">Per Kelas (Terlama → Tercepat)</option>
                  <option value="class_asc">Per Kelas (Tercepat → Terlama)</option>
                  <option value="name_asc">Nama Siswa (A-Z)</option>
                </>
              )}
              {activeTab === 'nilai' && (
                <>
                  <option value="class_desc">Per Kelas (Tertinggi → Terendah)</option>
                  <option value="desc">Tertinggi ke Terendah (Semua Kelas)</option>
                  <option value="asc">Terendah ke Tertinggi (Semua Kelas)</option>
                  <option value="class_asc">Per Kelas (Terendah → Tertinggi)</option>
                  <option value="name_asc">Nama Siswa (A-Z)</option>
                </>
              )}
            </select>
          </div>

          {activeTab === 'pelanggaran' ? (
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Filter Pelanggaran
              </label>
              <select
                value={onlyViolators ? 'violators' : 'all'}
                onChange={(e) => setOnlyViolators(e.target.value === 'violators')}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="violators">Hanya yang Melanggar (&gt; 0)</option>
                <option value="all">Semua Siswa (termasuk 0)</option>
              </select>
            </div>
          ) : activeTab === 'nilai' ? (
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Ketuntasan (KKM 75)
              </label>
              <select
                value={scoreStatusFilter}
                onChange={(e) =>
                  setScoreStatusFilter(e.target.value as '' | 'tuntas' | 'belum_tuntas')
                }
                className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Semua Siswa</option>
                <option value="tuntas">Tuntas (≥ 75)</option>
                <option value="belum_tuntas">Belum Tuntas (&lt; 75)</option>
              </select>
            </div>
          ) : (
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleResetFilters}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-all"
              >
                <i className="fas fa-rotate-left mr-1" /> Reset Filter
              </button>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Cari Siswa
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nama / ID Siswa..."
                className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {activeTab !== 'durasi' && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  title="Reset Filter"
                  className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-600 hover:bg-slate-50 flex-shrink-0"
                >
                  <i className="fas fa-rotate-left" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Pengolahan & Katrol Nilai (khusus tab Rerata Nilai) */}
      {activeTab === 'nilai' && (
        <div className="flex-shrink-0 bg-indigo-50/70 rounded-xl border border-indigo-200/80 p-2.5 shadow-2xs space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-indigo-900/80 mb-1">
                Cakupan Status Ujian
              </label>
              <select
                value={includeCurang ? 'all' : 'completed_only'}
                onChange={(e) => setIncludeCurang(e.target.value === 'all')}
                className="w-full h-8 px-2.5 rounded-lg border border-indigo-200 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="all">
                  Completed + Curang {curangStudentCountInCohort > 0 ? `(${curangStudentCountInCohort} siswa curang)` : ''}
                </option>
                <option value="completed_only">Hanya Selesai Normal (Completed)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-indigo-900/80 mb-1">
                Mode Tampilan Nilai
              </label>
              <select
                value={scoreMode}
                onChange={(e) => setScoreMode(e.target.value as ScoreMode)}
                className="w-full h-8 px-2.5 rounded-lg border border-indigo-200 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="raw">Nilai Murni (Skala 0–100)</option>
                <option value="proportional">Katrol Proporsional (0 tetap 0 → Target Max)</option>
                <option value="linear">Katrol Linear Min–Max (Target Min → Max)</option>
              </select>
            </div>

            {scoreMode === 'linear' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-indigo-900/80">
                    Target Nilai Min
                  </label>
                  <button
                    type="button"
                    onClick={() => setTargetMinInput('75')}
                    className="text-[10px] font-bold text-indigo-700 hover:underline"
                    title="Gunakan batas KKM 75 sebagai Target Min"
                  >
                    Pakai KKM 75
                  </button>
                </div>
                <input
                  type="number"
                  min={0}
                  max={safeScale.targetMax}
                  value={targetMinInput}
                  onChange={(e) => setTargetMinInput(e.target.value)}
                  onBlur={() => setTargetMinInput(String(safeScale.targetMin))}
                  className="w-full h-8 px-2.5 rounded-lg border border-indigo-200 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            )}

            {scoreMode !== 'raw' && (
              <div>
                <label className="block text-[11px] font-semibold text-indigo-900/80 mb-1">
                  Target Nilai Max
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={targetMaxInput}
                  onChange={(e) => setTargetMaxInput(e.target.value)}
                  onBlur={() => setTargetMaxInput(String(safeScale.targetMax))}
                  className="w-full h-8 px-2.5 rounded-lg border border-indigo-200 text-xs bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-indigo-950/80">
            <div className="flex items-center gap-1.5 flex-wrap">
              <i className="fas fa-circle-info text-indigo-600" />
              {cohortBounds.actualMin !== null && cohortBounds.actualMax !== null ? (
                scoreMode === 'raw' ? (
                  <span>
                    <strong>Nilai Min &amp; Max</strong> adalah skor riil terendah/tertinggi yang diraih tiap siswa
                    (skala 0–100). Aktual tampil:{' '}
                    <strong>
                      Min {cohortBounds.actualMin} – Max {cohortBounds.actualMax}
                    </strong>{' '}
                    (Target Max: 100).
                  </span>
                ) : scoreMode === 'proportional' ? (
                  cohortBounds.actualMax > 0 ? (
                    <span>
                      <strong>Katrol Proporsional aktif</strong> (tidak mengubah data ujian): nilai dikali{' '}
                      <code>
                        {safeScale.targetMax}/{cohortBounds.actualMax}
                      </code>{' '}
                      sehingga <strong>0 tetap 0</strong> dan nilai tertinggi{' '}
                      <strong>
                        {cohortBounds.actualMax} → {safeScale.targetMax}
                      </strong>
                      .
                    </span>
                  ) : (
                    <span>
                      <strong>Katrol Proporsional aktif</strong>: seluruh nilai aktual masih 0 sehingga tidak dapat diskalakan.
                    </span>
                  )
                ) : (
                  <span>
                    <strong>Katrol Linear Min–Max aktif</strong> (tidak mengubah data ujian): rentang{' '}
                    <strong>
                      [{cohortBounds.actualMin}..{cohortBounds.actualMax}]
                    </strong>{' '}
                    dipetakan ke{' '}
                    <strong>
                      [{safeScale.targetMin}..{safeScale.targetMax}]
                    </strong>
                    .
                    {safeScale.targetMin < cohortBounds.actualMin && (
                      <span className="ml-1 text-amber-700 font-semibold">
                        (Target Min lebih rendah dari Min riil {cohortBounds.actualMin}, sebagian nilai bisa turun.)
                      </span>
                    )}
                  </span>
                )
              ) : (
                <span>Belum ada data nilai ujian selesai pada filter saat ini.</span>
              )}
            </div>

            {scoreMode === 'raw' &&
              cohortBounds.actualMax !== null &&
              cohortBounds.actualMax > 0 &&
              cohortBounds.actualMax < 100 && (
                <button
                  type="button"
                  onClick={() => {
                    setScoreMode('proportional');
                    setTargetMaxInput('100');
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-semibold text-[11px] hover:bg-indigo-700 transition-colors flex-shrink-0"
                >
                  <i className="fas fa-wand-magic-sparkles" />
                  Katrol Max {cohortBounds.actualMax} → 100
                </button>
              )}
          </div>
        </div>
      )}

      {/* Error & Feedback Banner */}
      {error && (
        <div className="flex-shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
          <i className="fas fa-circle-exclamation mr-1.5" />
          {error}
        </div>
      )}
      {actionFeedback && (
        <div
          className={`flex-shrink-0 rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
            actionFeedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span>
            <i
              className={`fas ${
                actionFeedback.type === 'ok' ? 'fa-circle-check' : 'fa-circle-exclamation'
              } mr-1.5`}
            />
            {actionFeedback.text}
          </span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="text-[11px] font-bold opacity-70 hover:opacity-100"
            aria-label="Tutup notifikasi"
          >
            <i className="fas fa-times" />
          </button>
        </div>
      )}
      {activeTab === 'pelanggaran' && selectedVisibleViolationUserIds.length > 0 && (
        <div className="flex-shrink-0 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-rose-900 font-semibold">
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold">
              {selectedVisibleViolationUserIds.length} siswa dipilih
            </span>
            <span className="text-[11px] text-rose-800">
              {filterJenisUjian || filterSubject
                ? `Lingkup hapus: ${[filterJenisUjian, filterSubject].filter(Boolean).join(' • ')}`
                : 'Lingkup hapus: semua ujian'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedViolationUserIds(new Set())}
              disabled={deletingViolations}
              className="h-7 px-2.5 rounded-lg border border-rose-200 bg-white text-rose-700 text-[11px] font-semibold hover:bg-rose-100/60 transition-all disabled:opacity-50"
            >
              Batal Pilih
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteSelectedViolations()}
              disabled={deletingViolations}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition-all shadow-2xs disabled:opacity-60"
            >
              <i className={`fas ${deletingViolations ? 'fa-spinner fa-spin' : 'fa-trash-can'} text-[11px]`} />
              {deletingViolations
                ? 'Menghapus...'
                : `Hapus Data Pelanggaran (${selectedVisibleViolationUserIds.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Ringkasan Per Kelas (Toggleable) */}
      {showClassSummary && classSummaries.length > 0 && (
        <div className="flex-shrink-0 bg-white rounded-xl border border-indigo-200/90 shadow-2xs overflow-hidden">
          <div className="px-3 py-2 bg-indigo-50/70 border-b border-indigo-100 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
              <i className="fas fa-school text-indigo-600" />
              Ringkasan Mutu &amp; Pelanggaran Per Kelas ({scoreMode === 'raw' ? 'Nilai Murni' : 'Katrol Aktif'})
            </span>
            <button
              type="button"
              onClick={() => setShowClassSummary(false)}
              className="text-[11px] font-semibold text-indigo-700 hover:underline"
            >
              Sembunyikan
            </button>
          </div>
          <div className="max-h-48 overflow-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 text-[11px]">
                <tr>
                  <th className="px-3 py-1.5 font-bold">Kelas</th>
                  <th className="px-3 py-1.5 font-bold text-center">Siswa</th>
                  <th className="px-3 py-1.5 font-bold text-center">Rerata Nilai</th>
                  <th className="px-3 py-1.5 font-bold text-center">Tuntas (&ge; 75)</th>
                  <th className="px-3 py-1.5 font-bold text-center">Total Pelanggaran</th>
                  <th className="px-3 py-1.5 font-bold text-center">Rerata Durasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classSummaries.map((cs) => (
                  <tr key={cs.kelas} className="hover:bg-slate-50">
                    <td className="px-3 py-1.5 font-bold text-slate-800">{cs.kelas}</td>
                    <td className="px-3 py-1.5 text-center text-slate-600">{cs.studentCount}</td>
                    <td className="px-3 py-1.5 text-center font-bold text-indigo-700">{cs.avgScore}</td>
                    <td className="px-3 py-1.5 text-center text-slate-700">
                      {cs.tuntasPct !== null ? `${cs.tuntasCount}/${cs.scoreCount} (${cs.tuntasPct}%)` : '-'}
                    </td>
                    <td className="px-3 py-1.5 text-center font-semibold text-rose-600">{cs.totalViolations}</td>
                    <td className="px-3 py-1.5 text-center text-slate-600">{formatDurationMinutes(cs.avgDuration)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Table Area */}
      <div className="flex-1 min-h-0 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="h-48 flex items-center justify-center text-xs text-slate-500 gap-2">
              <i className="fas fa-spinner fa-spin text-indigo-600" /> Memuat data analisis ujian...
            </div>
          ) : activeTab === 'pelanggaran' ? (
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-800 text-white text-[11px] uppercase sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 text-center w-10">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua data pelanggaran yang tampil"
                      checked={allVisibleViolationsSelected}
                      disabled={selectableViolationUserIds.length === 0 || deletingViolations}
                      onChange={toggleSelectAllViolations}
                      className="w-3.5 h-3.5 rounded border-slate-400 text-rose-600 focus:ring-rose-500 cursor-pointer accent-rose-600 disabled:opacity-40"
                    />
                  </th>
                  <th className="px-3 py-2.5 text-center w-12">No</th>
                  <th className="px-3 py-2.5">ID Siswa</th>
                  <th className="px-3 py-2.5">Nama Siswa</th>
                  <th className="px-3 py-2.5 text-center">Kelas</th>
                  <th className="px-3 py-2.5 text-center">Total Pelanggaran</th>
                  <th className="px-3 py-2.5 text-center">Jumlah Kejadian</th>
                  <th className="px-3 py-2.5 text-center">Ujian Melanggar</th>
                  <th className="px-3 py-2.5 text-center">Tab Switch</th>
                  <th className="px-3 py-2.5 text-center">Lainnya</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredPelanggaran.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-slate-400">
                      Tidak ada data pelanggaran yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredPelanggaran.map((row, idx) => {
                    const isChecked = selectedViolationUserIds.has(row.userId);
                    const canSelect = row.totalPelanggaran > 0;
                    return (
                    <tr
                      key={row.userId}
                      className={`transition-colors ${
                        isChecked ? 'bg-rose-50/70 hover:bg-rose-50' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih pelanggaran ${row.nama}`}
                          checked={isChecked}
                          disabled={!canSelect || deletingViolations}
                          onChange={() => toggleSelectViolationUser(row.userId)}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer accent-rose-600 disabled:opacity-30 disabled:cursor-not-allowed"
                        />
                      </td>
                      <td className="px-3 py-2 text-center text-slate-500 font-medium">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                        {row.userId}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-800">{row.nama}</td>
                      <td className="px-3 py-2 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          {row.kelas}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`inline-block min-w-[2rem] px-2 py-0.5 rounded-full font-bold text-[11px] ${
                            row.totalPelanggaran >= 10
                              ? 'bg-rose-100 text-rose-700'
                              : row.totalPelanggaran > 0
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {row.totalPelanggaran}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center text-slate-700">{row.jumlahKejadian}</td>
                      <td className="px-3 py-2 text-center text-slate-700">
                        {row.jumlahUjianMelanggar}
                      </td>
                      <td className="px-3 py-2 text-center text-amber-700 font-medium">
                        {row.tabSwitchCount}
                      </td>
                      <td className="px-3 py-2 text-center text-purple-700 font-medium">
                        {row.otherViolationCount}
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : activeTab === 'durasi' ? (
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-800 text-white text-[11px] uppercase sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 text-center w-12">No</th>
                  <th className="px-3 py-2.5">ID Siswa</th>
                  <th className="px-3 py-2.5">Nama Siswa</th>
                  <th className="px-3 py-2.5 text-center">Kelas</th>
                  <th className="px-3 py-2.5 text-center">Ujian Selesai</th>
                  <th className="px-3 py-2.5 text-center">Rata-Rata Durasi</th>
                  <th className="px-3 py-2.5 text-center">Tercepat</th>
                  <th className="px-3 py-2.5 text-center">Terlama</th>
                  <th className="px-3 py-2.5 text-center">% Alokasi Waktu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredDurasi.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      Tidak ada data durasi ujian yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredDurasi.map((row, idx) => (
                    <tr key={row.userId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-3 py-2 text-center text-slate-500 font-medium">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                        {row.userId}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-800">{row.nama}</td>
                      <td className="px-3 py-2 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          {row.kelas}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center text-slate-700">{row.jumlahUjian}</td>
                      <td className="px-3 py-2 text-center font-bold text-blue-700">
                        {formatDurationMinutes(row.avgDurationMinutes)}
                      </td>
                      <td className="px-3 py-2 text-center text-emerald-700">
                        {row.minDurationMinutes !== null ? `${row.minDurationMinutes} mnt` : '-'}
                      </td>
                      <td className="px-3 py-2 text-center text-amber-700">
                        {row.maxDurationMinutes !== null ? `${row.maxDurationMinutes} mnt` : '-'}
                      </td>
                      <td className="px-3 py-2 text-center">
                        {row.avgDurationPct !== null ? (
                          <span className="inline-block px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold text-[11px]">
                            {row.avgDurationPct}%
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-800 text-white text-[11px] uppercase sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 text-center w-12">No</th>
                  <th className="px-3 py-2.5">ID Siswa</th>
                  <th className="px-3 py-2.5">Nama Siswa</th>
                  <th className="px-3 py-2.5 text-center">Kelas</th>
                  <th className="px-3 py-2.5 text-center">Ujian Selesai</th>
                  <th className="px-3 py-2.5 text-center">
                    {safeScale.mode === 'raw' ? 'Rata-Rata Nilai' : 'Rata-Rata (Katrol)'}
                  </th>
                  <th
                    className="px-3 py-2.5 text-center"
                    title="Nilai ujian terendah yang diraih siswa pada filter saat ini"
                  >
                    {safeScale.mode === 'raw' ? 'Nilai Min (Riil)' : 'Nilai Min (Katrol)'}
                  </th>
                  <th
                    className="px-3 py-2.5 text-center"
                    title="Nilai ujian tertinggi yang diraih siswa pada filter saat ini (bukan target skor maksimal 100)"
                  >
                    {safeScale.mode === 'raw' ? 'Nilai Max (Riil)' : 'Nilai Max (Katrol)'}
                  </th>
                  <th className="px-3 py-2.5 text-center">Predikat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredNilai.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      Tidak ada data nilai ujian yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredNilai.map((row, idx) => (
                    <tr key={row.userId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-3 py-2 text-center text-slate-500 font-medium">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                        {row.userId}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-800">{row.nama}</td>
                      <td className="px-3 py-2 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          {row.kelas}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center text-slate-700">
                        <div>{row.jumlahUjian}</div>
                        {!includeCurang && row.curangCount > 0 && (
                          <div className="text-[10px] text-amber-600">
                            {row.curangCount} curang dilewati
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`font-bold ${
                            row.avgScore === null
                              ? 'text-slate-400'
                              : row.avgScore >= 75
                                ? 'text-emerald-700'
                                : 'text-rose-600'
                          }`}
                        >
                          {row.avgScore !== null ? row.avgScore.toFixed(2) : '-'}
                        </span>
                        {safeScale.mode !== 'raw' && row.rawAvgScore !== null && (
                          <div className="text-[10px] text-slate-400">
                            murni: {row.rawAvgScore.toFixed(2)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center text-slate-600">
                        <div>{row.minScore !== null ? row.minScore : '-'}</div>
                        {safeScale.mode !== 'raw' && row.rawMinScore !== null && (
                          <div className="text-[10px] text-slate-400">murni: {row.rawMinScore}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center text-slate-600">
                        <div>{row.maxScore !== null ? row.maxScore : '-'}</div>
                        {safeScale.mode !== 'raw' && row.rawMaxScore !== null && (
                          <div className="text-[10px] text-slate-400">murni: {row.rawMaxScore}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border font-bold text-[11px] ${
                            PREDIKAT_BADGE[row.predikat] || PREDIKAT_BADGE['-']
                          }`}
                        >
                          {row.predikat}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
