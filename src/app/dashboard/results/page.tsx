'use client';
// src/app/dashboard/results/page.tsx

import { useEffect, useMemo, useState } from 'react';
import { SessionUser, ExamResult, Exam } from '@/types';
import { getPredikat } from '@/lib/scoring';
import { createAuthHeaders, isAdminOrKepsekRole } from '@/lib/role-access';

export default function ResultsPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [results, setResults] = useState<ExamResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [kkm, setKkm] = useState<number>(75);
  const [showDayaSerap, setShowDayaSerap] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [selectedResponseIds, setSelectedResponseIds] = useState<Set<string>>(new Set());
  const [deletingBulk, setDeletingBulk] = useState(false);
  const isAdmin = isAdminOrKepsekRole(session?.role);
  
  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    async function loadExams() {
      try {
        const res = await fetch('/api/exams', { headers: createAuthHeaders(s) });
        const data = await res.json();
        const sorted = (Array.isArray(data) ? data : []).sort((a: Exam, b: Exam) => {
          const subCmp = String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' });
          if (subCmp !== 0) return subCmp;
          return String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { sensitivity: 'base' });
        });
        setExams(sorted);
      } catch {
        setExams([]);
      }
    }

    void loadExams();
  }, []);

  useEffect(() => {
    if (!selectedExam) return;
    setFilterClass('');
    setFilterStatus('');
    const s = (() => {
      try {
        const raw = sessionStorage.getItem('ujianSession');
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    })();
    if (!s) return;

    async function loadSelectedResults() {
      setLoading(true);
      setSelectedResponseIds(new Set());
      try {
        const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${s.userID}&token=${s.token}`);
        const data = await res.json();
        const sorted = (Array.isArray(data) ? data : []).sort((a: ExamResult, b: ExamResult) => {
          const classCmp = String(a.class || '').localeCompare(String(b.class || ''), 'id', { numeric: true, sensitivity: 'base' });
          if (classCmp !== 0) return classCmp;
          return String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
        });
        setResults(sorted);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }

    void loadSelectedResults();
  }, [selectedExam]);

  function parseDownloadFilename(contentDisposition: string | null, fallback: string) {
    if (!contentDisposition) return fallback;
    const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8Match?.[1]) return decodeURIComponent(utf8Match[1]);
    const simpleMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
    return simpleMatch?.[1] || fallback;
  }

  function downloadBlobFile(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function exportExcel() {
    if (!results.length || !selectedExam || !session) return;
    setExporting(true);
    try {
      const res = await fetch(
        `/api/responses/export-excel?examId=${encodeURIComponent(selectedExam)}&userID=${encodeURIComponent(session.userID)}&token=${encodeURIComponent(session.token)}`
      );

      if (!res.ok) {
        let message = 'Gagal mengekspor file Excel.';
        try {
          const data = await res.json();
          if (data?.error) message = data.error;
        } catch {}
        alert(message);
        return;
      }

      const exam = exams.find(e => e.exam_id === selectedExam);
      const examLabel = exam ? `${exam.subject}_${exam.kelas}` : selectedExam;
      const fallback = `rekap_nilai_${examLabel.toLowerCase().replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      const filename = parseDownloadFilename(res.headers.get('content-disposition'), fallback);
      const blob = await res.blob();
      downloadBlobFile(blob, filename);
    } catch {
      alert('Terjadi kesalahan saat mengekspor file Excel.');
    } finally {
      setExporting(false);
    }
  }

  function exportCSV() {
    if (!filtered.length || !selectedExam) {
      alert('Tidak ada data yang dapat diekspor.');
      return;
    }
    const exam = exams.find(e => e.exam_id === selectedExam);
    const examLabel = exam ? `${exam.subject}_${exam.kelas}` : selectedExam;
    const headers = ['No', 'User ID', 'Nama Siswa', 'Kelas', 'Nilai', 'Predikat', 'Status', 'Waktu Mulai', 'Waktu Selesai'];
    const rows = filtered.map((r, i) => [
      i + 1,
      `="${r.studentId}"`,
      `"${(r.name || '').replace(/"/g, '""')}"`,
      `"${r.class || '-'}"`,
      r.score || 0,
      `"${getPredikat(r.score).label}"`,
      `"${r.status}"`,
      `"${r.startTime || '-'}"`,
      `"${r.submitTime || '-'}"`,
    ]);
    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(row => row.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const fallback = `rekap_nilai_${examLabel.toLowerCase().replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`;
    downloadBlobFile(blob, fallback);
  }

  async function deleteResult(responseId: string, studentName: string) {
    if (!session || !isAdmin) return;
    const isKepsek = session.role === 'Kepala Sekolah';
    const confirmMsg = isKepsek
      ? `[Mode Pengawasan Kepala Sekolah]\nHapus data ujian milik "${studentName}"?\n\nSiswa akan bisa mengerjakan ujian ini kembali dari awal. Lanjutkan hanya jika memang diperlukan.`
      : `Hapus data ujian milik "${studentName}"?\n\nSiswa akan bisa mengerjakan ujian ini kembali dari awal.`;
    if (!confirm(confirmMsg)) return;

    setDeleting(responseId);
    try {
      const res = await fetch('/api/responses/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          responseId,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setResults(prev => prev.filter(r => r.responseId !== responseId));
        setSelectedResponseIds(prev => {
          const next = new Set(prev);
          next.delete(responseId);
          return next;
        });
        alert(`Data ujian "${studentName}" berhasil dihapus. Siswa dapat mengerjakan ujian ulang.`);
      } else {
        alert('Gagal menghapus: ' + data.message);
      }
    } catch {
      alert('Terjadi kesalahan. Coba lagi.');
    }
    setDeleting(null);
  }

  async function deleteSelectedResults() {
    if (!session || !isAdmin || selectedVisibleIds.length === 0 || deletingBulk) return;
    const isKepsek = session.role === 'Kepala Sekolah';
    const confirmMsg = isKepsek
      ? `[Mode Pengawasan Kepala Sekolah]\nHapus ${selectedVisibleIds.length} data ujian terpilih?\n\nSiswa terkait akan bisa mengerjakan ujian ini kembali dari awal. Lanjutkan hanya jika memang diperlukan.`
      : `Hapus ${selectedVisibleIds.length} data ujian terpilih?\n\nSiswa terkait akan bisa mengerjakan ujian ini kembali dari awal.`;
    if (!confirm(confirmMsg)) return;

    setDeletingBulk(true);
    try {
      const res = await fetch('/api/responses/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          responseIds: selectedVisibleIds,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const deletedSet = new Set(selectedVisibleIds);
        setResults(prev => prev.filter(r => !deletedSet.has(r.responseId)));
        setSelectedResponseIds(new Set());
        alert(`${selectedVisibleIds.length} data ujian berhasil dihapus. Siswa terkait dapat mengerjakan ujian ulang.`);
      } else {
        alert('Gagal menghapus data terpilih: ' + data.message);
      }
    } catch {
      alert('Terjadi kesalahan saat menghapus data terpilih.');
    } finally {
      setDeletingBulk(false);
    }
  }

  const classOptions = useMemo(() => {
    const set = new Set(results.map(r => r.class).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
  }, [results]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return results
      .filter(r => {
        const matchSearch = !q ||
          r.name?.toLowerCase().includes(q) ||
          r.studentId?.toLowerCase().includes(q) ||
          r.class?.toLowerCase().includes(q);
        const matchClass = !filterClass || r.class === filterClass;
        const matchStatus = !filterStatus || r.status === filterStatus;
        return matchSearch && matchClass && matchStatus;
      })
      .sort((a, b) => {
        const classCmp = String(a.class || '').localeCompare(String(b.class || ''), 'id', { numeric: true, sensitivity: 'base' });
        if (classCmp !== 0) return classCmp;
        return String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
      });
  }, [results, search, filterClass, filterStatus]);

  const visibleResponseIds = useMemo(
    () => filtered.map(r => r.responseId).filter(Boolean),
    [filtered]
  );

  const selectedVisibleIds = useMemo(
    () => visibleResponseIds.filter(id => selectedResponseIds.has(id)),
    [visibleResponseIds, selectedResponseIds]
  );

  const isAllResultsSelected =
    visibleResponseIds.length > 0 &&
    selectedVisibleIds.length === visibleResponseIds.length;

  function toggleSelectAllResults() {
    setSelectedResponseIds(prev => {
      const next = new Set(prev);
      if (isAllResultsSelected) {
        for (const id of visibleResponseIds) next.delete(id);
      } else {
        for (const id of visibleResponseIds) next.add(id);
      }
      return next;
    });
  }

  function toggleSelectResult(responseId: string) {
    setSelectedResponseIds(prev => {
      const next = new Set(prev);
      if (next.has(responseId)) next.delete(responseId);
      else next.add(responseId);
      return next;
    });
  }

  const stats = useMemo(() => {
    const completed = filtered.filter(r => {
      const st = String(r.status || '').trim().toLowerCase();
      return st === 'completed' || st === 'selesai';
    });
    const completedScores = completed.map(r => r.score || 0);
    const total = filtered.length;
    const avg = completedScores.length
      ? Math.round(completedScores.reduce((s, v) => s + v, 0) / completedScores.length)
      : 0;
    const highest = completedScores.length ? Math.max(...completedScores) : 0;
    const lowest = completedScores.length ? Math.min(...completedScores) : 0;
    const passed = filtered.filter(r => (r.score || 0) >= kkm).length;
    const passPercent = total > 0 ? Math.round((passed / total) * 100) : 0;
    return { total, completedCount: completed.length, avg, highest, lowest, passed, passPercent };
  }, [filtered, kkm]);

  const predikatDistribution = useMemo(() => {
    const total = filtered.length || 1;
    const a = filtered.filter(r => (r.score || 0) >= 90).length;
    const b = filtered.filter(r => (r.score || 0) >= 80 && (r.score || 0) < 90).length;
    const c = filtered.filter(r => (r.score || 0) >= 75 && (r.score || 0) < 80).length;
    const d = filtered.filter(r => (r.score || 0) < 75).length;
    return [
      { label: 'A (Sangat Baik)', range: '90-100', count: a, pct: Math.round((a / total) * 100), color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
      { label: 'B (Baik)', range: '80-89', count: b, pct: Math.round((b / total) * 100), color: 'text-blue-700 bg-blue-50 border-blue-200' },
      { label: 'C (Cukup)', range: '75-79', count: c, pct: Math.round((c / total) * 100), color: 'text-amber-700 bg-amber-50 border-amber-200' },
      { label: 'D (Kurang)', range: '<75', count: d, pct: Math.round((d / total) * 100), color: 'text-rose-700 bg-rose-50 border-rose-200' },
    ];
  }, [filtered]);

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
      {/* Header Halaman Minimalis */}
      <div className="flex-shrink-0 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-chart-bar text-purple-600 text-base sm:text-lg" /> Rekap Nilai
          </h1>
          <span className="hidden md:inline text-xs text-slate-400">| Monitor &amp; unduh rekapitulasi hasil ujian</span>
        </div>
        {results.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={exportCSV}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-semibold text-xs transition-all shadow-2xs"
              title="Unduh rekap cepat ke file CSV"
            >
              <i className="fas fa-file-csv text-xs" /> Ekspor CSV ({filtered.length})
            </button>
            <button
              onClick={exportExcel}
              disabled={exporting}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-green-600 text-white font-semibold text-xs hover:bg-green-700 transition-all disabled:opacity-60 disabled:cursor-not-allowed shadow-2xs"
              title="Unduh rekap resmi terformat ke Excel (.xlsx)"
            >
              {exporting ? (
                <>
                  <i className="fas fa-circle-notch fa-spin text-xs" /> Menyiapkan Excel...
                </>
              ) : (
                <>
                  <i className="fas fa-file-excel text-xs" /> Ekspor Excel Resmi
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Exam selector & Filters - Segaris Minimalis */}
      <div className="dash-card px-3 py-2 flex items-center justify-between gap-2 flex-wrap flex-shrink-0 text-xs">
        <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[220px]">
          <label className="font-bold text-slate-600 flex-shrink-0 flex items-center gap-1.5">
            <i className="fas fa-folder-open text-purple-600 text-xs" /> Paket:
          </label>
          <select
            value={selectedExam}
            onChange={(e) => setSelectedExam(e.target.value)}
            className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer flex-1 min-w-[200px] max-w-md"
          >
            <option value="">-- Pilih Paket Ujian --</option>
            {exams.map((e) => (
              <option key={e.exam_id} value={e.exam_id}>
                {e.subject} - Kelas {e.kelas} ({e.status})
              </option>
            ))}
          </select>
        </div>

        {results.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer w-auto min-w-[115px]"
              aria-label="Filter Kelas"
            >
              <option value="">Semua Kelas ({classOptions.length})</option>
              {classOptions.map((k) => (
                <option key={k} value={k}>
                  Kelas {k}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer w-auto min-w-[110px]"
              aria-label="Filter Status"
            >
              <option value="">Semua Status</option>
              <option value="Completed">Selesai</option>
              <option value="In Progress">Sedang Ujian</option>
              <option value="Curang">Curang</option>
            </select>

            <div className="relative min-w-[170px]">
              <input
                type="text"
                placeholder="Cari nama / NIS..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-7 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
              <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[11px]" />
            </div>
          </div>
        )}
      </div>

      {/* Reactive Stats Minimalis & Dropdown Daya Serap */}
      {results.length > 0 && (
        <div className="flex-shrink-0 space-y-1.5">
          <div className="dash-card px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap text-xs">
            {/* Stats Badges Seukuran Teks */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 font-semibold" title="Total Siswa Terdata">
                <i className="fas fa-users text-slate-400 text-[10px]" />
                <span className="text-slate-500 font-normal">Siswa:</span>
                <span className="font-bold text-slate-800">{stats.total}</span>
                <span className="text-[10px] text-slate-400 font-normal">({stats.completedCount} selesai)</span>
              </span>

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-700 font-semibold" title="Nilai Rata-rata Ujian">
                <i className="fas fa-chart-line text-blue-500 text-[10px]" />
                <span className="text-blue-600 font-normal">Rata:</span>
                <span className="font-bold text-blue-800">{stats.avg}</span>
              </span>

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold" title="Nilai Tertinggi">
                <i className="fas fa-arrow-up text-emerald-500 text-[10px]" />
                <span className="text-emerald-600 font-normal">Max:</span>
                <span className="font-bold text-emerald-800">{stats.highest}</span>
              </span>

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-semibold" title="Nilai Terendah">
                <i className="fas fa-arrow-down text-rose-500 text-[10px]" />
                <span className="text-rose-600 font-normal">Min:</span>
                <span className="font-bold text-rose-800">{stats.lowest}</span>
              </span>

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-800 font-semibold" title={`Ketuntasan Berdasarkan KKM ≥${kkm}`}>
                <i className="fas fa-check-circle text-teal-600 text-[10px]" />
                <span className="text-teal-700 font-normal">Tuntas (≥{kkm}):</span>
                <span className="font-bold">{stats.passed}/{stats.total}</span>
                <span className="text-[10px] text-teal-600 font-bold">({stats.passPercent}%)</span>
              </span>
            </div>

            {/* Tombol Toggle Daya Serap / Predikat */}
            <button
              onClick={() => setShowDayaSerap((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-semibold text-xs transition-all ${
                showDayaSerap
                  ? 'border-purple-300 bg-purple-100 text-purple-800'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
              title="Buka / tutup rincian distribusi predikat dan pengaturan KKM"
            >
              <i className="fas fa-layer-group text-purple-600 text-[10px]" />
              <span>Daya Serap &amp; KKM</span>
              <i className={`fas fa-chevron-${showDayaSerap ? 'up' : 'down'} text-[10px]`} />
            </button>
          </div>

          {/* Panel Daya Serap Dropdown (Hanya tampil jika diklik) */}
          {showDayaSerap && (
            <div className="dash-card p-2.5 border border-purple-200 bg-purple-50/40 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-bold text-slate-700 flex items-center gap-1.5">
                  <i className="fas fa-layer-group text-purple-600" />
                  Distribusi Nilai &amp; Predikat (Daya Serap)
                </div>
                <div className="flex items-center gap-2 text-slate-600">
                  <span>Standar KKM:</span>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={kkm}
                    onChange={(e) => setKkm(Math.max(1, Math.min(100, Number(e.target.value) || 75)))}
                    className="w-16 px-2 py-0.5 rounded border border-slate-300 font-bold text-center text-slate-800 bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {predikatDistribution.map((p) => (
                  <div key={p.label} className={`p-2 rounded-xl border ${p.color} bg-white/90`}>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs">{p.label}</span>
                      <span className="text-[10px] font-mono opacity-70">({p.range})</span>
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="text-base font-bold font-heading">{p.count}</span>
                      <span className="text-[11px] opacity-70">siswa ({p.pct}%)</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Table */}
      {results.length > 0 && (
        <div className="dash-card dash-card-table flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="px-3 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2 flex-shrink-0 bg-white/95 z-10">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 text-xs">
              <i className="fas fa-table text-purple-500" /> Daftar Nilai Siswa
              <span className="bg-purple-100 text-purple-700 text-[11px] font-bold px-2 py-0.5 rounded-full">
                {filtered.length}
              </span>
            </h2>
            {isAdmin && (
              <span className="hidden sm:inline text-[11px] text-slate-400">
                <i className="fas fa-trash text-red-400 mr-1" /> Ceklis beberapa baris atau klik hapus untuk reset ujian ulang
              </span>
            )}
          </div>
          {isAdmin && selectedVisibleIds.length > 0 && (
            <div className="px-3 py-2 border-b border-red-200 bg-red-50/90 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-red-600 text-white font-bold text-[11px]">
                {selectedVisibleIds.length} data ujian dipilih
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedResponseIds(new Set())}
                  disabled={deletingBulk}
                  className="h-7 px-2.5 rounded-lg border border-red-200 bg-white text-red-700 text-[11px] font-semibold hover:bg-red-100/60 disabled:opacity-50"
                >
                  Batal Pilih
                </button>
                <button
                  type="button"
                  onClick={() => { void deleteSelectedResults(); }}
                  disabled={deletingBulk}
                  className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold transition-all disabled:opacity-60"
                >
                  <i className={`fas ${deletingBulk ? 'fa-circle-notch fa-spin' : 'fa-trash'}`} />
                  {deletingBulk ? 'Menghapus...' : `Hapus Terpilih (${selectedVisibleIds.length})`}
                </button>
              </div>
            </div>
          )}
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-sm">
              Tidak ada data yang sesuai pencarian atau filter yang dipilih.
            </div>
          ) : (
            <>
              <div className="md:hidden flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
                {isAdmin && visibleResponseIds.length > 0 && (
                  <label className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isAllResultsSelected}
                        disabled={deletingBulk}
                        onChange={toggleSelectAllResults}
                        className="w-4 h-4 rounded border-slate-300 text-red-600 accent-red-600"
                      />
                      Pilih Semua ({visibleResponseIds.length})
                    </span>
                    {selectedVisibleIds.length > 0 && (
                      <span className="text-red-600 font-bold">{selectedVisibleIds.length} dipilih</span>
                    )}
                  </label>
                )}
                {filtered.map((r) => {
                  const predikat = getPredikat(r.score);
                  const scoreColor =
                    r.score >= 80 ? 'text-green-600' : r.score >= 60 ? 'text-blue-600' : 'text-red-500';
                  const isChecked = isAdmin && selectedResponseIds.has(r.responseId);

                  return (
                    <div
                      key={r.responseId}
                      className={`rounded-xl border p-2.5 space-y-2 ${
                        isChecked ? 'border-red-400 bg-red-50/40 ring-1 ring-red-200' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {isAdmin && (
                            <input
                              type="checkbox"
                              aria-label={`Pilih ${r.name}`}
                              checked={isChecked}
                              disabled={deletingBulk}
                              onChange={() => toggleSelectResult(r.responseId)}
                              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-red-600 accent-red-600"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 text-sm truncate">{r.name}</p>
                            <p className="text-xs text-slate-400 truncate">{r.studentId}</p>
                          </div>
                        </div>
                        <div className={`font-bold text-lg font-heading ${scoreColor}`}>
                          {r.score}
                          <span className="text-[11px] text-slate-400 font-normal">/100</span>
                        </div>
                      </div>

                      <div className="text-xs text-slate-500">
                        Kelas: <span className="font-semibold text-slate-700">{r.class}</span>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`badge ${
                          r.status === 'Completed' ? 'bg-green-100 text-green-700' :
                          r.status === 'Curang' ? 'bg-red-100 text-red-700' :
                          'bg-amber-100 text-amber-700'
                        }`}>
                          {r.status}
                        </span>
                        {r.status === 'Completed' && (
                          <span className="text-xs font-semibold" style={{ color: predikat.color }}>
                            {predikat.label}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 text-xs">
                        <div className="rounded-lg bg-slate-50 p-2">
                          <p className="text-slate-400">Mulai</p>
                          <p className="text-slate-600 mt-0.5">{r.startTime}</p>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-2">
                          <p className="text-slate-400">Selesai</p>
                          <p className="text-slate-600 mt-0.5">{r.submitTime || '-'}</p>
                        </div>
                      </div>


                      {isAdmin && (
                        <button
                          onClick={() => deleteResult(r.responseId, r.name)}
                          disabled={deleting === r.responseId}
                          title={`Hapus data ujian ${r.name} agar bisa ujian ulang`}
                          className="w-full px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 text-xs font-semibold"
                        >
                          {deleting === r.responseId
                            ? <i className="fas fa-circle-notch fa-spin" />
                            : <i className="fas fa-trash" />
                          }
                          {deleting === r.responseId ? 'Menghapus...' : 'Hapus Data'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                <table className="table-modern min-w-[780px]">
                  <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                    <tr>
                      {isAdmin && (
                        <th className="w-10 text-center">
                          <input
                            type="checkbox"
                            aria-label="Pilih semua data nilai"
                            checked={isAllResultsSelected}
                            disabled={visibleResponseIds.length === 0 || deletingBulk}
                            onChange={toggleSelectAllResults}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-red-600 accent-red-600 cursor-pointer"
                          />
                        </th>
                      )}
                      <th>No</th>
                      <th>Nama Siswa</th>
                      <th>Kelas</th>
                      <th>Nilai</th>
                      <th>Mulai</th>
                      <th>Selesai</th>
                      <th>Status</th>
                      {isAdmin && <th>Aksi</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r, i) => {
                      const isChecked = isAdmin && selectedResponseIds.has(r.responseId);
                      return (
                      <tr key={r.responseId} className={isChecked ? 'bg-red-50/50' : ''}>
                        {isAdmin && (
                          <td className="text-center">
                            <input
                              type="checkbox"
                              aria-label={`Pilih ${r.name}`}
                              checked={isChecked}
                              disabled={deletingBulk}
                              onChange={() => toggleSelectResult(r.responseId)}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-red-600 accent-red-600 cursor-pointer"
                            />
                          </td>
                        )}
                        <td className="text-slate-400 text-sm">{i + 1}</td>
                        <td>
                          <div className="font-semibold text-slate-800 text-sm">{r.name}</div>
                          <div className="text-xs text-slate-400">{r.studentId}</div>
                        </td>
                        <td className="text-sm text-slate-600">{r.class}</td>
                        <td>
                          <div className={`inline-flex items-center gap-1 font-bold text-lg font-heading ${
                            r.score >= 80 ? 'text-green-600' : r.score >= 60 ? 'text-blue-600' : 'text-red-500'
                          }`}>
                            {r.score}
                            <span className="text-xs text-slate-400 font-normal">/ 100</span>
                          </div>
                        </td>
                        <td className="text-xs text-slate-500">{r.startTime}</td>
                        <td className="text-xs text-slate-500">{r.submitTime || '-'}</td>
                        <td>
                          <div className="space-y-1">
                            <span className={`badge ${
                              r.status === 'Completed' ? 'bg-green-100 text-green-700' :
                              r.status === 'Curang' ? 'bg-red-100 text-red-700' :
                              'bg-amber-100 text-amber-700'
                            }`}>
                              {r.status}
                            </span>
                            {r.status === 'Completed' && (
                              <div className="text-xs font-semibold" style={{ color: getPredikat(r.score).color }}>
                                {getPredikat(r.score).label}
                              </div>
                            )}
                          </div>
                        </td>
                        {isAdmin && (
                          <td>
                            <button
                              onClick={() => deleteResult(r.responseId, r.name)}
                              disabled={deleting === r.responseId}
                              title={`Hapus data ujian ${r.name} agar bisa ujian ulang`}
                              className="p-2 rounded-lg hover:bg-red-50 text-red-400 hover:text-red-600 transition-all disabled:opacity-50 flex items-center gap-1.5 text-xs font-semibold"
                            >
                              {deleting === r.responseId
                                ? <i className="fas fa-circle-notch fa-spin" />
                                : <i className="fas fa-trash" />
                              }
                              <span>{deleting === r.responseId ? 'Menghapus...' : 'Hapus'}</span>
                            </button>
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {!loading && selectedExam && results.length === 0 && (
        <div className="dash-card p-8 text-center text-slate-400">
          <i className="fas fa-inbox text-4xl mb-2 block" />
          Belum ada peserta yang mengerjakan ujian ini.
        </div>
      )}
    </div>
  );
}
