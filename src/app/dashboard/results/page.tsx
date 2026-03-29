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
  const isAdmin = session?.role === 'Admin';
  
  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    async function loadExams() {
      try {
        const res = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
        const data = await res.json();
        setExams(Array.isArray(data) ? data : []);
      } catch {
        setExams([]);
      }
    }

    void loadExams();
  }, []);

  useEffect(() => {
    if (!selectedExam) return;
    const s = (() => {
      try {
        const raw = sessionStorage.getItem('ujianSession');
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    })();
    if (!s) return;

    async function loadSelectedResults() {
      setLoading(true);
      try {
        const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${s.userID}&token=${s.token}`);
        const data = await res.json();
        setResults(Array.isArray(data) ? data : []);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }

    void loadSelectedResults();
  }, [selectedExam]);

  async function loadResults() {
    const s = (() => {
      try {
        const raw = sessionStorage.getItem('ujianSession');
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    })();
    if (!s || !selectedExam) return;
    setLoading(true);
    const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setResults(Array.isArray(data) ? data : []);
    setLoading(false);
  }

  function exportExcel() {
    if (!results.length) return;

    // Cari nama ujian dari daftar exams
    const exam = exams.find(e => e.exam_id === selectedExam);
    const examLabel = exam ? `${exam.subject}_${exam.kelas}` : selectedExam;

    // Header CSV
    const headers = ['No','Nama Siswa','Kelas','ID Siswa','Nilai','Predikat','Mulai','Selesai','Status'];

    // Fungsi predikat lokal
    const predikat = (score: number) =>
      score >= 90 ? 'A - Sangat Baik'
      : score >= 80 ? 'B - Baik'
      : score >= 75 ? 'C - Cukup'
      : score >= 60 ? 'D - Kurang'
      : 'E - Sangat Kurang';

    // Data rows
    const rows = filtered.map((r, i) => [
      i + 1,
      r.name,
      r.class,
      r.studentId,
      r.score,
      predikat(r.score),
      r.startTime,
      r.submitTime || '-',
      r.status,
    ]);

    // Statistik di bawah
    const completedScores = filtered.filter(r => r.status === 'Completed').map(r => r.score);
    const avg = completedScores.length
      ? Math.round(completedScores.reduce((a, b) => a + b, 0) / completedScores.length) : 0;
    const highest = completedScores.length ? Math.max(...completedScores) : 0;
    const lowest  = completedScores.length ? Math.min(...completedScores) : 0;
    const lulus   = completedScores.filter(s => s >= 75).length;

    const allRows = [
      [`REKAP NILAI UJIAN - ${examLabel.toUpperCase()}`],
      [],
      headers,
      ...rows,
      [],
      ['STATISTIK'],
      ['Total Peserta', filtered.length],
      ['Rata-rata Nilai', avg],
      ['Nilai Tertinggi', highest],
      ['Nilai Terendah', lowest],
      ['Lulus (>=75)', `${lulus} / ${completedScores.length}`],
      [`Tidak Lulus`, `${completedScores.length - lulus} / ${completedScores.length}`],
      [`Persentase Lulus`, completedScores.length
        ? `${Math.round((lulus / completedScores.length) * 100)}%` : '0%'],
    ];

    // Build CSV dengan BOM agar Excel baca UTF-8 dengan benar
    const csv = '\uFEFF' + allRows
      .map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `rekap_nilai_${examLabel.toLowerCase().replace(/\s+/g,'_')}_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function deleteResult(responseId: string, studentName: string) {
    if (!session || !isAdmin) return;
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
        alert(`Data ujian "${studentName}" berhasil dihapus. Siswa dapat mengerjakan ujian ulang.`);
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
    <div className="space-y-3 sm:space-y-4 fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 font-heading">Rekap Nilai</h1>
            <p className="text-slate-500 text-sm">Monitor dan unduh hasil ujian siswa</p>
          </div>
          {results.length > 0 && (
            <button onClick={exportExcel}
              className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-green-600 text-white font-semibold text-sm hover:bg-green-700 transition-all w-full sm:w-auto">
              <i className="fas fa-file-excel" /> Export Excel
            </button>
          )}
        </div>
        {/* Exam selector */}
      <div className="dash-card p-2.5 sm:p-3">
        <div className="flex flex-col sm:flex-row gap-1.5">
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)} className="input-modern flex-1">
            <option value="">-- Pilih Ujian --</option>
            {exams.map(e => (
              <option key={e.exam_id} value={e.exam_id}>{e.subject} - {e.kelas}</option>
            ))}
          </select>
          {results.length > 0 && (
            <button onClick={exportExcel}
              className="px-5 py-2 rounded-xl border-2 border-green-200 text-green-700 font-semibold hover:bg-green-50 flex items-center justify-center gap-2 transition-all w-full sm:w-auto text-sm">
              <i className="fas fa-file-excel" /> Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Stats */}
      {results.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: 'Rata-rata', value: avg, icon: 'fa-chart-line', color: 'bg-blue-50 text-blue-600' },
            { label: 'Tertinggi', value: highest, icon: 'fa-arrow-up', color: 'bg-green-50 text-green-600' },
            { label: 'Terendah', value: lowest, icon: 'fa-arrow-down', color: 'bg-red-50 text-red-600' },
            { label: 'Lulus (>=60)', value: `${passed}/${results.length}`, icon: 'fa-check-circle', color: 'bg-emerald-50 text-emerald-600' },
          ].map(s => (
            <div key={s.label} className={`dash-card p-2.5 ${s.color}`}>
              <div className="flex items-center gap-2">
                <i className={`fas ${s.icon} text-base`} />
                <div>
                  <div className="text-xl font-bold font-heading">{s.value}</div>
                  <div className="text-xs font-medium opacity-70">{s.label}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Info hapus data */}
      {isAdmin && results.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-amber-700">
        <i className="fas fa-info-circle text-amber-500 flex-shrink-0" />
        Hapus data ujian siswa <i className="fas fa-trash mx-1" /> agar siswa bisa mengerjakan ulang dari awal.
      </div>
      )}

      {/* Table */}
      {results.length > 0 && (
        <div className="dash-card">
          <div className="p-2.5 sm:p-3 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-2">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-table text-purple-500" /> Daftar Nilai
              <span className="bg-purple-100 text-purple-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
            </h2>
            <input
              type="text" placeholder="Cari nama / kelas..."
              value={search} onChange={e => setSearch(e.target.value)}
              className="input-modern w-full md:w-64 text-sm"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-sm">
              Tidak ada data yang sesuai pencarian.
            </div>
          ) : (
            <>
              <div className="md:hidden p-2.5 space-y-2.5">
                {filtered.map((r) => {
                  const predikat = getPredikat(r.score);
                  const scoreColor =
                    r.score >= 80 ? 'text-green-600' : r.score >= 60 ? 'text-blue-600' : 'text-red-500';

                  return (
                    <div key={r.responseId} className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 text-sm truncate">{r.name}</p>
                          <p className="text-xs text-slate-400 truncate">{r.studentId}</p>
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

              <div className="hidden md:block overflow-x-auto">
                <table className="table-modern min-w-[780px]">
                  <thead>
                    <tr>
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
                    ))}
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
