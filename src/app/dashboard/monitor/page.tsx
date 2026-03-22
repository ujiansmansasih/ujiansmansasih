'use client';
// src/app/dashboard/monitor/page.tsx - Monitor Ujian Real-time

import { useEffect, useState, useCallback, useRef } from 'react';
import { SessionUser } from '@/types';

interface ExamMonitor {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
  duration: number;
  pin: string;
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
  const [loadingExams, setLoadingExams]   = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [resetting, setResetting]         = useState<string | null>(null);
  const [search, setSearch]               = useState('');
  const [filterStatus, setFilterStatus]   = useState('');
  const [lastRefresh, setLastRefresh]     = useState<Date | null>(null);
  const requestSeqRef = useRef(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (s.role !== 'Admin') return;
    void loadExams(s);
  }, []);

  async function loadExams(s: SessionUser) {
    setLoadingExams(true);
    try {
      const res  = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
      const data = await res.json();
      const active = (Array.isArray(data) ? data : [])
        .filter((e: ExamMonitor) => ['Aktif','aktif','Non-Aktif','Completed'].includes(e.status))
        .sort((a: ExamMonitor, b: ExamMonitor) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime());
      setExams(active);
    } catch {
      setExams([]);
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
      setStudents(Array.isArray(data) ? data : []);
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

  async function selectExam(exam: ExamMonitor) {
    setSelectedExam(exam);
    setStudents([]);
    if (session) await loadStudents(session, exam);
  }

  async function resetStudent(student: StudentStatus) {
    if (!session || !confirm(
      `Reset sesi ujian untuk ${student.nama}?\n\n✅ Jawaban yang sudah dikerjakan TETAP TERSIMPAN\n🔄 Siswa dapat login ulang untuk melanjutkan dari jawaban terakhir\n\nLakukan reset?`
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
      } else {
        alert('Gagal reset: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan saat reset.'); }
    setResetting(null);
  }

  async function forceSubmit(student: StudentStatus) {
    if (!session || !confirm(`Paksa selesaikan ujian ${student.nama}?`)) return;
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
      } else {
        alert('Gagal: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan.'); }
    setResetting(null);
  }

  if (session?.role !== 'Admin') {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-lock text-5xl mb-3 block" />
          Halaman ini hanya untuk Admin.
        </div>
      </div>
    );
  }

  const filtered = students.filter(s => {
    const matchSearch = !search ||
      s.nama.toLowerCase().includes(search.toLowerCase()) ||
      s.user_id.toLowerCase().includes(search.toLowerCase()) ||
      s.kelas.toLowerCase().includes(search.toLowerCase());
    const matchStatus = !filterStatus || s.status === filterStatus;
    return matchSearch && matchStatus;
  });

  const stats = {
    total:      students.length,
    inProgress: students.filter(s => s.status === 'In Progress').length,
    completed:  students.filter(s => s.status === 'Completed').length,
    curang:     students.filter(s => s.status === 'Curang').length,
    belumMulai: students.filter(s => s.status === 'Belum Mulai').length,
  };

  return (
    <div className="space-y-4 sm:space-y-5 fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-satellite-dish text-blue-500" /> Monitor Ujian
          </h1>
          <p className="text-slate-500 text-sm">Pantau jalannya ujian siswa secara real-time</p>
        </div>
        {selectedExam && (
          <div className="w-full md:w-auto flex flex-wrap items-center gap-2">
            <span className="w-full sm:w-auto flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border-2 bg-slate-50 border-slate-200 text-slate-500">
              <i className="fas fa-hand-pointer" />
              Refresh Manual
            </span>
            <button
              onClick={() => { if (session) void loadStudents(session, selectedExam); }}
              disabled={loadingStudents}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border-2 border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-all">
              <i className={`fas fa-sync ${loadingStudents ? 'fa-spin' : ''}`} /> Refresh
            </button>
            {lastRefresh && (
              <span className="w-full sm:w-auto text-xs text-slate-400">
                Update: {lastRefresh.toLocaleTimeString('id-ID')}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Kiri: Daftar Ujian */}
        <div className="dash-card">
          <div className="p-4 border-b border-slate-100">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 text-sm">
              <i className="fas fa-list text-purple-500" /> Pilih Ujian
            </h2>
          </div>
          {loadingExams ? (
            <div className="p-8 text-center text-slate-400">
              <i className="fas fa-circle-notch fa-spin text-2xl" />
            </div>
          ) : exams.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-sm">Tidak ada ujian tersedia</div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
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
                    className={`w-full text-left p-4 hover:bg-slate-50 transition-all
                      ${isSelected ? 'bg-blue-50 border-l-4 border-blue-500' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm text-slate-800 truncate">{exam.subject}</p>
                        <p className="text-xs text-slate-500 mt-0.5">Kelas {exam.kelas} - {exam.duration} menit</p>
                        <p className="text-xs text-slate-400 mt-0.5 font-mono">PIN: {exam.pin}</p>
                      </div>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-semibold flex-shrink-0 ${statusColor}`}>
                        {exam.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      {new Date(exam.start_date).toLocaleDateString('id-ID', {day:'2-digit',month:'short',year:'numeric'})}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Kanan: Monitor Siswa */}
        <div className="lg:col-span-2 space-y-4">
          {!selectedExam ? (
            <div className="dash-card p-12 text-center text-slate-400">
              <i className="fas fa-satellite-dish text-5xl mb-3 block opacity-30" />
              <p className="font-medium">Pilih ujian untuk mulai memantau</p>
            </div>
          ) : (
            <>
              {/* Stats */}
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                {[
                  { label: 'Total Siswa', val: stats.total,      color: 'bg-slate-50  border-slate-200',  text: 'text-slate-700', icon: 'fa-users'               },
                  { label: 'Sedang Ujian',val: stats.inProgress, color: 'bg-blue-50   border-blue-200',   text: 'text-blue-700',  icon: 'fa-clock'               },
                  { label: 'Selesai',     val: stats.completed,  color: 'bg-green-50  border-green-200',  text: 'text-green-700', icon: 'fa-check-circle'        },
                  { label: 'Curang',      val: stats.curang,     color: 'bg-red-50    border-red-200',    text: 'text-red-700',   icon: 'fa-exclamation-triangle'},
                ].map(s => (
                  <div key={s.label} className={`dash-card p-3 border-2 ${s.color}`}>
                    <div className={`text-2xl font-bold font-heading ${s.text}`}>{s.val}</div>
                    <div className={`text-xs font-semibold mt-0.5 flex items-center gap-1 ${s.text}`}>
                      <i className={`fas ${s.icon}`} /> {s.label}
                    </div>
                  </div>
                ))}
              </div>

              {/* Info ujian */}
              <div className="dash-card p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <span className="font-bold text-slate-800">{selectedExam.subject}</span>
                  <span className="text-slate-500 text-sm ml-2">- Kelas {selectedExam.kelas} - {selectedExam.duration} menit</span>
                </div>
                {stats.inProgress > 0 && (
                  <div className="flex items-center gap-2 text-xs text-blue-600 font-semibold">
                    <span className="w-2 h-2 bg-blue-500 rounded-full animate-pulse inline-block" />
                    {stats.inProgress} siswa sedang mengerjakan
                  </div>
                )}
              </div>

              {/* Filter & Search */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input type="text" placeholder="Cari nama / NIS / kelas..."
                  value={search} onChange={e => setSearch(e.target.value)}
                  className="input-modern text-sm w-full sm:flex-1 sm:min-w-48" />
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
                  className="input-modern text-sm w-full sm:w-44">
                  <option value="">Semua Status</option>
                  <option value="In Progress">Sedang Ujian</option>
                  <option value="Completed">Selesai</option>
                  <option value="Curang">Curang</option>
                  <option value="Belum Mulai">Belum Mulai</option>
                </select>
              </div>

              {/* Tabel Siswa */}
              <div className="dash-card overflow-hidden">
                {loadingStudents && students.length === 0 ? (
                  <div className="p-8 text-center text-slate-400">
                    <i className="fas fa-circle-notch fa-spin text-2xl" />
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-sm">
                    {students.length === 0 ? 'Belum ada siswa yang masuk ujian' : 'Tidak ada siswa yang sesuai filter'}
                  </div>
                ) : (
                  <>
                    <div className="md:hidden p-3 space-y-3">
                      {filtered.map(student => {
                        const cfg = STATUS_CONFIG[student.status] || STATUS_CONFIG['Belum Mulai'];
                        const pct = student.total_questions
                          ? Math.round(((student.answers_count || 0) / student.total_questions) * 100)
                          : 0;
                        const isResetting = resetting === student.response_id ||
                                            resetting === student.response_id + '-submit';

                        return (
                          <div key={student.response_id || student.user_id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="font-semibold text-sm text-slate-800 truncate">{student.nama}</p>
                                <p className="text-xs text-slate-400 font-mono truncate">{student.user_id}</p>
                              </div>
                              <span className={`text-xs px-2 py-1 rounded-full font-semibold border ${cfg.color}`}>
                                <i className={`fas ${cfg.icon} mr-1`} />{cfg.label}
                              </span>
                            </div>

                            <div className="text-xs text-slate-600">Kelas <span className="font-semibold">{student.kelas}</span></div>

                            <div className="grid grid-cols-2 gap-2 text-xs">
                              <div className="rounded-lg bg-slate-50 p-2">
                                <p className="text-slate-400">Progress</p>
                                {student.status === 'In Progress' && student.total_questions ? (
                                  <div className="mt-1.5 space-y-1.5">
                                    <div className="bg-slate-100 rounded-full h-1.5 w-full">
                                      <div className="bg-blue-500 h-1.5 rounded-full transition-all" style={{ width: `${pct}%` }} />
                                    </div>
                                    <p className="text-slate-500">{student.answers_count}/{student.total_questions}</p>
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
                                    ? new Date(student.start_time).toLocaleTimeString('id-ID', {hour:'2-digit',minute:'2-digit'})
                                    : '-'}
                                </p>
                                <p className="mt-1 text-slate-400">Pelanggaran</p>
                                {(student.violation_count || 0) > 0 ? (
                                  <p className="text-red-600 font-semibold">{student.violation_count}x</p>
                                ) : (
                                  <p className="text-slate-300">0</p>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-col sm:flex-row gap-2">
                              {(student.status === 'In Progress' || student.status === 'Curang') && (
                                <button
                                  onClick={() => resetStudent(student)}
                                  disabled={!!isResetting}
                                  title="Reset ujian siswa (hapus jawaban, siswa bisa masuk kembali)"
                                  className="w-full flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 border border-amber-200 text-xs font-semibold transition-all disabled:opacity-50">
                                  {isResetting && resetting === student.response_id
                                    ? <i className="fas fa-circle-notch fa-spin" />
                                    : <i className="fas fa-redo" />}
                                  Reset
                                </button>
                              )}
                              {student.status === 'In Progress' && (
                                <button
                                  onClick={() => forceSubmit(student)}
                                  disabled={!!isResetting}
                                  title="Paksa selesaikan ujian siswa ini"
                                  className="w-full flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 text-xs font-semibold transition-all disabled:opacity-50">
                                  {isResetting && resetting === student.response_id + '-submit'
                                    ? <i className="fas fa-circle-notch fa-spin" />
                                    : <i className="fas fa-stop-circle" />}
                                  Paksa Selesai
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="hidden md:block overflow-x-auto">
                      <table className="table-modern min-w-[980px]">
                        <thead>
                          <tr>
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
                          {filtered.map(student => {
                            const cfg       = STATUS_CONFIG[student.status] || STATUS_CONFIG['Belum Mulai'];
                            const pct       = student.total_questions
                              ? Math.round(((student.answers_count || 0) / student.total_questions) * 100)
                              : 0;
                            const isResetting = resetting === student.response_id ||
                                                resetting === student.response_id + '-submit';
                            return (
                              <tr key={student.response_id || student.user_id}>
                                <td>
                                  <div>
                                    <p className="font-semibold text-sm text-slate-800">{student.nama}</p>
                                    <p className="text-xs text-slate-400 font-mono">{student.user_id}</p>
                                  </div>
                                </td>
                                <td className="text-sm text-slate-600">{student.kelas}</td>
                                <td>
                                  <span className={`text-xs px-2 py-1 rounded-full font-semibold border ${cfg.color}`}>
                                    <i className={`fas ${cfg.icon} mr-1`} />{cfg.label}
                                  </span>
                                </td>
                                <td>
                                  {student.status === 'In Progress' && student.total_questions ? (
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 bg-slate-100 rounded-full h-1.5 w-20">
                                        <div className="bg-blue-500 h-1.5 rounded-full transition-all"
                                          style={{ width: `${pct}%` }} />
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
                                    ? new Date(student.start_time).toLocaleTimeString('id-ID', {hour:'2-digit',minute:'2-digit'})
                                    : '-'}
                                </td>
                                <td>
                                  {(student.violation_count || 0) > 0 ? (
                                    <span className="text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded-full">
                                      {student.violation_count}x
                                    </span>
                                  ) : (
                                    <span className="text-xs text-slate-300">0</span>
                                  )}
                                </td>
                                <td>
                                  <div className="flex items-center gap-1">
                                    {(student.status === 'In Progress' || student.status === 'Curang') && (
                                      <button
                                        onClick={() => resetStudent(student)}
                                        disabled={!!isResetting}
                                        title="Reset ujian siswa (hapus jawaban, siswa bisa masuk kembali)"
                                        className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 border border-amber-200 text-xs font-semibold transition-all disabled:opacity-50">
                                        {isResetting && resetting === student.response_id
                                          ? <i className="fas fa-circle-notch fa-spin" />
                                          : <i className="fas fa-redo" />}
                                        Reset
                                      </button>
                                    )}
                                    {student.status === 'In Progress' && (
                                      <button
                                        onClick={() => forceSubmit(student)}
                                        disabled={!!isResetting}
                                        title="Paksa selesaikan ujian siswa ini"
                                        className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 text-xs font-semibold transition-all disabled:opacity-50">
                                        {isResetting && resetting === student.response_id + '-submit'
                                          ? <i className="fas fa-circle-notch fa-spin" />
                                          : <i className="fas fa-stop-circle" />}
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
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
