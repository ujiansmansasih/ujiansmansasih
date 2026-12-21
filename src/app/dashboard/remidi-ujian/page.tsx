'use client';
// src/app/dashboard/remidi-ujian/page.tsx

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { openPrintableReport } from '@/lib/admin-report-print';
import { extractConfigMap, pickNonEmptyString } from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import { isAdminOrSuperRole } from '@/lib/role-access';

type RemidiCategory = 'nilai_rendah' | 'sedang_ujian' | 'curang' | 'belum_kirim';

interface RemidiItem {
  id: string;
  responseId: string;
  examId: string;
  subject: string;
  examKelas: string;
  studentId: string;
  studentName: string;
  studentClass: string;
  rawStatus: string;
  category: RemidiCategory;
  categoryLabel: string;
  score: number;
  answeredCount: number;
  startTime: string;
  submitTime: string;
}

const CATEGORY_BADGE: Record<RemidiCategory, { cls: string; icon: string }> = {
  nilai_rendah: {
    cls: 'bg-amber-50 border-amber-200 text-amber-800',
    icon: 'fa-arrow-trend-down',
  },
  sedang_ujian: {
    cls: 'bg-blue-50 border-blue-200 text-blue-800',
    icon: 'fa-spinner',
  },
  curang: {
    cls: 'bg-rose-50 border-rose-200 text-rose-800',
    icon: 'fa-triangle-exclamation',
  },
  belum_kirim: {
    cls: 'bg-purple-50 border-purple-200 text-purple-800',
    icon: 'fa-right-from-bracket',
  },
};

export default function RemidiUjianPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [items, setItems] = useState<RemidiItem[]>([]);
  const [activeJenisUjian, setActiveJenisUjian] = useState('');
  const [schoolName, setSchoolName] = useState('SMA NEGERI 1 SUMBERASIH');
  const [kkm, setKkm] = useState<number>(75);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [filterClass, setFilterClass] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterStudent, setFilterStudent] = useState('');
  const [filterCategory, setFilterCategory] = useState<'' | RemidiCategory>('');
  const [search, setSearch] = useState('');

  const loadData = useCallback(async (s: SessionUser, targetKkm: number) => {
    setLoading(true);
    setError('');
    try {
      const [res, cfgData] = await Promise.all([
        fetch(
          `/api/admin/remidi-ujian?userID=${encodeURIComponent(s.userID)}&token=${encodeURIComponent(s.token)}&kkm=${targetKkm}`,
          { cache: 'no-store' }
        ),
        fetchAppConfigClient(),
      ]);
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Gagal memuat data remedial ujian.');
        setItems([]);
      } else {
        setItems(Array.isArray(data.items) ? data.items : []);
        setActiveJenisUjian(String(data.activeJenisUjian || ''));
      }
      if (cfgData) {
        const cfgMap = extractConfigMap(cfgData);
        setSchoolName(pickNonEmptyString(cfgMap.app_name, 'SMA NEGERI 1 SUMBERASIH').toUpperCase());
      }
    } catch {
      setError('Terjadi kesalahan jaringan saat memuat data.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (!isAdminOrSuperRole(s.role)) {
      setError('Akses ditolak. Menu ini khusus Admin.');
      setLoading(false);
      return;
    }
    void loadData(s, 75);
  }, [loadData]);

  const classOptions = useMemo(() => {
    return Array.from(new Set(items.map((i) => i.studentClass).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' })
    );
  }, [items]);

  const subjectOptions = useMemo(() => {
    const scoped = filterClass ? items.filter((i) => i.studentClass === filterClass) : items;
    return Array.from(new Set(scoped.map((i) => i.subject).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'id', { sensitivity: 'base' })
    );
  }, [items, filterClass]);

  const studentOptions = useMemo(() => {
    const scoped = items.filter((i) => {
      if (filterClass && i.studentClass !== filterClass) return false;
      if (filterSubject && i.subject !== filterSubject) return false;
      return true;
    });
    const map = new Map<string, { id: string; name: string; kelas: string }>();
    for (const item of scoped) {
      if (!map.has(item.studentId)) {
        map.set(item.studentId, {
          id: item.studentId,
          name: item.studentName,
          kelas: item.studentClass,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'id', { sensitivity: 'base' })
    );
  }, [items, filterClass, filterSubject]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filterClass && item.studentClass !== filterClass) return false;
      if (filterSubject && item.subject !== filterSubject) return false;
      if (filterStudent && item.studentId !== filterStudent) return false;
      if (filterCategory && item.category !== filterCategory) return false;
      if (q) {
        const hay = `${item.studentName} ${item.studentId} ${item.studentClass} ${item.subject} ${item.categoryLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filterClass, filterSubject, filterStudent, filterCategory, search]);

  const stats = useMemo(() => {
    return {
      total: filtered.length,
      nilaiRendah: filtered.filter((i) => i.category === 'nilai_rendah').length,
      sedangUjian: filtered.filter((i) => i.category === 'sedang_ujian').length,
      curang: filtered.filter((i) => i.category === 'curang').length,
      belumKirim: filtered.filter((i) => i.category === 'belum_kirim').length,
    };
  }, [filtered]);

  function handlePrint(rowsToPrint: RemidiItem[], customSubtitle?: string) {
    const categoryTextMap: Record<string, string> = {
      '': 'Semua Kategori',
      nilai_rendah: `Nilai Rendah (< ${kkm})`,
      sedang_ujian: 'Sedang Ujian',
      curang: 'Curang',
      belum_kirim: 'Belum Kirim Jawaban / Logout Tidak Sempurna',
    };

    const ok = openPrintableReport<RemidiItem>({
      title: 'DAFTAR PESERTA REMEDIAL UJIAN',
      subtitle:
        customSubtitle ||
        `Siswa status sedang ujian, nilai rendah (< ${kkm}), curang, dan belum kirim jawaban sampai logout`,
      schoolName,
      jenisUjian: activeJenisUjian || 'UJIAN ONLINE',
      filtersSummary: [
        { label: 'Kelas', value: filterClass || 'Semua Kelas' },
        { label: 'Mapel', value: filterSubject || 'Semua Mapel' },
        {
          label: 'Siswa',
          value: filterStudent
            ? studentOptions.find((s) => s.id === filterStudent)?.name || filterStudent
            : search.trim() || 'Semua Siswa',
        },
        { label: 'Kategori', value: categoryTextMap[filterCategory] || 'Semua Kategori' },
      ],
      statsSummary: [
        { label: 'Total Remedial', value: rowsToPrint.length },
        { label: 'Nilai Rendah', value: rowsToPrint.filter((r) => r.category === 'nilai_rendah').length },
        { label: 'Sedang Ujian', value: rowsToPrint.filter((r) => r.category === 'sedang_ujian').length },
        { label: 'Curang', value: rowsToPrint.filter((r) => r.category === 'curang').length },
        { label: 'Belum Kirim', value: rowsToPrint.filter((r) => r.category === 'belum_kirim').length },
      ],
      columns: [
        { header: 'No', align: 'center', width: '28px', render: (_, idx) => String(idx + 1) },
        { header: 'ID Siswa', width: '80px', render: (r) => r.studentId },
        { header: 'Nama Siswa', render: (r) => r.studentName },
        { header: 'Kelas', align: 'center', width: '60px', render: (r) => r.studentClass },
        { header: 'Mata Pelajaran', render: (r) => r.subject },
        { header: 'Kategori / Status', width: '130px', render: (r) => r.categoryLabel },
        { header: 'Nilai', align: 'center', width: '42px', render: (r) => String(r.score) },
        { header: 'Terjawab', align: 'center', width: '55px', render: (r) => `${r.answeredCount} soal` },
        { header: 'Mulai / Selesai', width: '125px', render: (r) => `${r.startTime} / ${r.submitTime}` },
      ],
      rows: rowsToPrint,
      footerNote: 'Gunakan dialog cetak browser untuk mencetak langsung atau memilih "Save as PDF".',
    });
    if (!ok) {
      alert('Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan PDF.');
    }
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
      {/* Header */}
      <div className="flex-shrink-0 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-redo-alt text-rose-600 text-base sm:text-lg" /> Remedial Ujian
          </h1>
          <span className="hidden md:inline text-xs text-slate-400">
            | Sedang ujian, nilai rendah, curang, dan belum kirim jawaban sempurna
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {session && isAdminOrSuperRole(session.role) && (
            <button
              onClick={() => void loadData(session, kkm)}
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 font-semibold text-xs transition-all shadow-2xs disabled:opacity-60"
            >
              <i className={`fas fa-sync-alt text-xs ${loading ? 'fa-spin' : ''}`} /> Muat Ulang
            </button>
          )}
          <button
            onClick={() => handlePrint(filtered)}
            disabled={loading || filtered.length === 0}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
            title="Cetak atau Simpan sebagai PDF"
          >
            <i className="fas fa-print text-xs" /> Print / Save as PDF ({filtered.length})
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="dash-card px-3 py-2 flex items-center justify-between gap-2 flex-wrap flex-shrink-0 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap flex-1">
          <select
            value={filterClass}
            onChange={(e) => {
              setFilterClass(e.target.value);
              setFilterStudent('');
            }}
            className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer min-w-[120px]"
            aria-label="Filter Kelas"
          >
            <option value="">Semua Kelas ({classOptions.length})</option>
            {classOptions.map((cls) => (
              <option key={cls} value={cls}>
                Kelas {cls}
              </option>
            ))}
          </select>

          <select
            value={filterSubject}
            onChange={(e) => {
              setFilterSubject(e.target.value);
              setFilterStudent('');
            }}
            className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer min-w-[140px] max-w-[200px]"
            aria-label="Filter Mapel"
          >
            <option value="">Semua Mapel ({subjectOptions.length})</option>
            {subjectOptions.map((sub) => (
              <option key={sub} value={sub}>
                {sub}
              </option>
            ))}
          </select>

          <select
            value={filterStudent}
            onChange={(e) => setFilterStudent(e.target.value)}
            className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer min-w-[160px] max-w-[220px]"
            aria-label="Filter Siswa"
          >
            <option value="">Semua Siswa ({studentOptions.length})</option>
            {studentOptions.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name} ({st.kelas})
              </option>
            ))}
          </select>

          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value as '' | RemidiCategory)}
            className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer min-w-[145px]"
            aria-label="Filter Kategori"
          >
            <option value="">Semua Kategori</option>
            <option value="nilai_rendah">Nilai Rendah (&lt; {kkm})</option>
            <option value="sedang_ujian">Sedang Ujian</option>
            <option value="curang">Curang</option>
            <option value="belum_kirim">Belum Kirim Jawaban</option>
          </select>

          <div className="inline-flex items-center gap-1 h-8 px-2 rounded-lg border border-slate-300 bg-white">
            <span className="text-slate-500 font-semibold">KKM:</span>
            <input
              type="number"
              min={1}
              max={100}
              value={kkm}
              onChange={(e) => {
                const next = Math.max(1, Math.min(100, Number(e.target.value) || 75));
                setKkm(next);
              }}
              onBlur={() => {
                if (session && isAdminOrSuperRole(session.role)) void loadData(session, kkm);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && session && isAdminOrSuperRole(session.role)) {
                  void loadData(session, kkm);
                }
              }}
              className="w-12 text-xs font-bold text-slate-800 focus:outline-none text-center"
              aria-label="Batas KKM"
            />
          </div>

          <div className="relative min-w-[165px] flex-1 max-w-xs">
            <input
              type="text"
              placeholder="Cari nama / NIS / mapel..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-7 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
            <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[11px]" />
          </div>

          {(filterClass || filterSubject || filterStudent || filterCategory || search) && (
            <button
              onClick={() => {
                setFilterClass('');
                setFilterSubject('');
                setFilterStudent('');
                setFilterCategory('');
                setSearch('');
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 font-semibold text-xs"
            >
              Reset Filter
            </button>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="dash-card px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap flex-shrink-0 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
            <span className="font-normal">Total Remedial:</span>
            <span className="font-bold">{stats.total}</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
            <span className="font-normal">Nilai Rendah:</span>
            <span className="font-bold">{stats.nilaiRendah}</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
            <span className="font-normal">Sedang Ujian:</span>
            <span className="font-bold">{stats.sedangUjian}</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
            <span className="font-normal">Curang:</span>
            <span className="font-bold">{stats.curang}</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-purple-800 font-semibold">
            <span className="font-normal">Belum Kirim:</span>
            <span className="font-bold">{stats.belumKirim}</span>
          </span>
        </div>
        {activeJenisUjian && (
          <span className="text-[11px] font-semibold text-slate-500">
            Periode Aktif: <strong className="text-slate-700">{activeJenisUjian}</strong>
          </span>
        )}
      </div>

      {/* Content */}
      <div className="dash-card flex-1 min-h-0 flex flex-col overflow-hidden">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-slate-500 text-sm gap-2">
            <i className="fas fa-circle-notch fa-spin text-2xl text-blue-500" />
            <span>Memuat data remedial ujian...</span>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-rose-600 text-sm gap-2">
            <i className="fas fa-exclamation-triangle text-2xl" />
            <span>{error}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-slate-500 text-sm gap-2">
            <i className="fas fa-check-circle text-3xl text-emerald-500" />
            <span className="font-semibold text-slate-700">Tidak ada data remedial ujian.</span>
            <span className="text-xs text-slate-400">Tidak ditemukan siswa yang memenuhi kriteria remedial pada filter ini.</span>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-slate-100 text-slate-700 border-b border-slate-200 z-10">
                <tr>
                  <th className="py-2 px-2.5 font-bold w-10 text-center">No</th>
                  <th className="py-2 px-2.5 font-bold">ID Siswa</th>
                  <th className="py-2 px-2.5 font-bold">Nama Siswa</th>
                  <th className="py-2 px-2.5 font-bold text-center">Kelas</th>
                  <th className="py-2 px-2.5 font-bold">Mata Pelajaran</th>
                  <th className="py-2 px-2.5 font-bold">Kategori / Status</th>
                  <th className="py-2 px-2.5 font-bold text-center">Nilai</th>
                  <th className="py-2 px-2.5 font-bold text-center">Terjawab</th>
                  <th className="py-2 px-2.5 font-bold">Mulai / Selesai</th>
                  <th className="py-2 px-2.5 font-bold text-center w-28">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item, idx) => {
                  const badge = CATEGORY_BADGE[item.category];
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2 px-2.5 text-center text-slate-500 font-medium">{idx + 1}</td>
                      <td className="py-2 px-2.5 font-mono text-slate-600">{item.studentId}</td>
                      <td className="py-2 px-2.5 font-semibold text-slate-800">{item.studentName}</td>
                      <td className="py-2 px-2.5 text-center">
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                          {item.studentClass}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 font-medium text-slate-700">{item.subject}</td>
                      <td className="py-2 px-2.5">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold text-[11px] ${badge.cls}`}>
                          <i className={`fas ${badge.icon} text-[9px]`} /> {item.categoryLabel}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 text-center font-bold text-slate-800">{item.score}</td>
                      <td className="py-2 px-2.5 text-center text-slate-600">{item.answeredCount} soal</td>
                      <td className="py-2 px-2.5 text-slate-500 text-[11px]">
                        <div>{item.startTime}</div>
                        <div className="text-slate-400">Selesai: {item.submitTime}</div>
                      </td>
                      <td className="py-2 px-2.5 text-center">
                        <button
                          onClick={() =>
                            handlePrint(
                              [item],
                              `Data Remedial Ujian: ${item.studentName} (${item.studentClass}) - ${item.subject}`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-[11px] transition-colors"
                          title="Print / Save as PDF untuk siswa ini"
                        >
                          <i className="fas fa-file-pdf text-[10px]" /> Print / PDF
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
