'use client';
// src/app/dashboard/results/page.tsx

import { useEffect, useState } from 'react';
import { SessionUser, ExamResult, Exam } from '@/types';
import { getPredikat } from '@/lib/scoring';

export default function ResultsPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [results, setResults] = useState<ExamResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    fetch(`/api/exams?userID=${s.userID}&token=${s.token}`).then(r => r.json()).then(setExams);
  }, []);

  async function loadResults() {
    if (!session || !selectedExam) return;
    setLoading(true);
    const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${session.userID}&token=${session.token}`);
    const data = await res.json();
    setResults(Array.isArray(data) ? data : []);
    setLoading(false);
  }

  async function exportExcel() {
    if (!session || !selectedExam) return;
    setExporting(true);
    try {
      const res = await fetch(
        `/api/responses/export-excel?examID=${selectedExam}&userID=${session.userID}&token=${session.token}`
      );
      if (!res.ok) { alert('Gagal export Excel.'); return; }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      const cd   = res.headers.get('Content-Disposition') || '';
      const fn   = cd.match(/filename="(.+)"/)?.[1] || 'rekap_nilai.xlsx';
      a.download = fn;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch { alert('Terjadi kesalahan saat export.'); }
    setExporting(false);
  }

  async function deleteResult(responseId: string, studentName: string) {
    if (!session) return;
    if (!confirm(`Hapus data ujian milik "${studentName}"?\n\nSiswa akan bisa mengerjakan ujian ini kembali dari awal.`)) return;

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
        alert(`✅ Data ujian "${studentName}" berhasil dihapus. Siswa dapat mengerjakan ujian ulang.`);
      } else {
        alert('Gagal menghapus: ' + data.message);
      }
    } catch {
      alert('Terjadi kesalahan. Coba lagi.');
    }
    setDeleting(null);
  }

    const filtered = results.filter(r =>
    r.name?.toLowerCase().includes(search.toLowerCase()) ||
    r.studentId?.toLowerCase().includes(search.toLowerCase()) ||
    r.class?.toLowerCase().includes(search.toLowerCase())
  );

  const completedResults = results.filter(r => r.status === 'Completed');
  const avg = completedResults.length
    ? Math.round(completedResults.reduce((s, r) => s + (r.score || 0), 0) / completedResults.length)
    : 0;
  const highest = results.length ? Math.max(...results.map(r => r.score || 0)) : 0;
  const lowest = results.length ? Math.min(...results.map(r => r.score || 0)) : 0;
  const passed = results.filter(r => (r.score || 0) >= 60).length;

  return (
    <div className="space-y-6 fade-in">
      <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 font-heading">Rekap Nilai</h1>
            <p className="text-slate-500 text-sm">Monitor dan unduh hasil ujian siswa</p>
          </div>
          {results.length > 0 && (
            <button onClick={exportExcel} disabled={exporting}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-600 text-white font-semibold text-sm hover:bg-green-700 disabled:opacity-50 transition-all">
              {exporting
                ? <><i className="fas fa-circle-notch fa-spin" /> Mengexport...</>
                : <><i className="fas fa-file-excel" /> Export Excel</>}
            </button>
          )}
        </div>
        {/* Exam selector */}
      <div className="dash-card p-5">
        <div className="flex flex-col sm:flex-row gap-3">
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)} className="input-modern flex-1">
            <option value="">-- Pilih Ujian --</option>
            {exams.map(e => (
              <option key={e.exam_id} value={e.exam_id}>{e.subject} – {e.kelas}</option>
            ))}
          </select>
          <button onClick={loadResults} disabled={!selectedExam || loading}
            className="btn-primary px-6 flex items-center gap-2 disabled:opacity-50">
            <i className={`fas ${loading ? 'fa-circle-notch fa-spin' : 'fa-search'}`} />
            Tampilkan
          </button>
          {results.length > 0 && (
            <button onClick={exportExcel}
              className="px-6 py-2.5 rounded-xl border-2 border-green-200 text-green-700 font-semibold hover:bg-green-50 flex items-center gap-2 transition-all">
              <i className="fas fa-file-excel" /> Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Stats */}
      {results.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { label: 'Rata-rata', value: avg, icon: 'fa-chart-line', color: 'bg-blue-50 text-blue-600' },
            { label: 'Tertinggi', value: highest, icon: 'fa-arrow-up', color: 'bg-green-50 text-green-600' },
            { label: 'Terendah', value: lowest, icon: 'fa-arrow-down', color: 'bg-red-50 text-red-600' },
            { label: 'Lulus (≥60)', value: `${passed}/${results.length}`, icon: 'fa-check-circle', color: 'bg-emerald-50 text-emerald-600' },
          ].map(s => (
            <div key={s.label} className={`dash-card p-4 ${s.color}`}>
              <div className="flex items-center gap-3">
                <i className={`fas ${s.icon} text-xl`} />
                <div>
                  <div className="text-2xl font-bold font-heading">{s.value}</div>
                  <div className="text-xs font-medium opacity-70">{s.label}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Info hapus data */}
      {results.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <i className="fas fa-info-circle text-amber-500 mt-0.5" />
          <div className="text-sm text-amber-700">
            <strong>Keterangan:</strong> Untuk mengizinkan siswa ujian ulang, hapus data ujian siswa tersebut
            dengan klik ikon <i className="fas fa-trash" /> di kolom Aksi. Siswa dapat langsung login dan mengerjakan ujian dari awal.
          </div>
        </div>
      )}

      {/* Table */}
      {results.length > 0 && (
        <div className="dash-card">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-table text-purple-500" /> Daftar Nilai
              <span className="bg-purple-100 text-purple-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
            </h2>
            <input
              type="text" placeholder="Cari nama / kelas..."
              value={search} onChange={e => setSearch(e.target.value)}
              className="input-modern w-48 text-sm"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="table-modern">
              <thead>
                <tr>
                  <th>No</th>
                  <th>Nama Siswa</th>
                  <th>Kelas</th>
                  <th>Nilai</th>
                  <th>Mulai</th>
                  <th>Selesai</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r, i) => (
                  <tr key={r.responseId}>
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

                    {/* ✅ FIX: td Status — pisah dari td Aksi */}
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

                    {/* ✅ FIX: td Aksi — berdiri sendiri */}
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
                        <span className="hidden sm:inline">
                          {deleting === r.responseId ? 'Menghapus...' : 'Hapus'}
                        </span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && selectedExam && results.length === 0 && (
        <div className="dash-card p-12 text-center text-slate-400">
          <i className="fas fa-inbox text-5xl mb-3 block" />
          Belum ada peserta yang mengerjakan ujian ini.
        </div>
      )}
    </div>
  );
}