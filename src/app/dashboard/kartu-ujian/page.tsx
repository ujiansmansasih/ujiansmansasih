'use client';
// src/app/dashboard/kartu-ujian/page.tsx

import { useEffect, useState, useRef } from 'react';
import { SessionUser } from '@/types';

interface Student {
  user_id: string;
  nama: string;
  kelas: string;
  nis: string;
  password?: string;
  is_active: boolean;
  role: string;
}

interface KepsekConfig {
  nama_kepsek: string;
  nip_kepsek: string;
  nama_sekolah: string;
  app_logo: string;
  nama_ujian: string;
  tahun_ajaran: string;
}

export default function KartuUjianPage() {
  const [session, setSession]           = useState<SessionUser | null>(null);
  const [students, setStudents]         = useState<Student[]>([]);
  const [loading, setLoading]           = useState(true);
  const [filterKelas, setFilterKelas]   = useState('');
  const [listKelas, setListKelas]       = useState<string[]>([]);
  const [ttdUrl, setTtdUrl]             = useState(''); // URL barcode/ttd digital
  const [uploadingTtd, setUploadingTtd] = useState(false);
  const [showConfig, setShowConfig]     = useState(false);
  const [printing, setPrinting]         = useState(false);
  const ttdFileRef = useRef<HTMLInputElement>(null);
  const [config, setConfig] = useState<KepsekConfig>({
    nama_kepsek:  '',
    nip_kepsek:   '',
    nama_sekolah: 'SMA NEGERI 1 SUMBERASIH',
    app_logo:     '/logosekolah.png',
    nama_ujian:   'PSAJ',
    tahun_ajaran: new Date().getFullYear() + '/' + (new Date().getFullYear() + 1),
  });

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (s.role !== 'Admin') return;

    // Load ttd dari localStorage jika ada
    const savedTtd = localStorage.getItem('kartu_ttd_url');
    if (savedTtd) setTtdUrl(savedTtd);

    async function loadInitialData() {
      try {
        const usersRes = await fetch(`/api/users?userID=${s.userID}&token=${s.token}`);
        const users = await usersRes.json();
        const cfgRes = await fetch('/api/config');
        const cfg = await cfgRes.json();

        const siswa = (Array.isArray(users) ? users : [])
          .filter((u: Student) => u.role === 'Siswa' && u.is_active);
        setStudents(siswa);
        setListKelas(cfg.listKelas || []);
        if (cfg.config) {
          setConfig(c => ({
            ...c,
            nama_sekolah: cfg.config.app_name || c.nama_sekolah,
            nama_kepsek: cfg.config.nama_kepsek || c.nama_kepsek,
            nip_kepsek: cfg.config.nip_kepsek || c.nip_kepsek,
            nama_ujian: cfg.config.nama_ujian || c.nama_ujian,
            tahun_ajaran: cfg.config.tahun_ajaran || c.tahun_ajaran,
          }));
        }
      } finally {
        setLoading(false);
      }
    }

    void loadInitialData();
  }, []);

  async function handleUploadTtd(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setUploadingTtd(true);
    const file = e.target.files[0];
    const formData = new FormData();
    formData.append('file', file);
    formData.append('userID', session.userID);
    formData.append('token', session.token);
    try {
      const res  = await fetch('/api/question-bank/upload-image', { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success && data.url) {
        setTtdUrl(data.url);
        localStorage.setItem('kartu_ttd_url', data.url);
      } else {
        alert('Upload gagal: ' + data.message);
      }
    } catch { alert('Terjadi kesalahan saat upload.'); }
    setUploadingTtd(false);
    if (ttdFileRef.current) ttdFileRef.current.value = '';
  }

  const filtered = students.filter(s => !filterKelas || s.kelas === filterKelas);

  const now = new Date();
  const BULAN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  const tglStr = `Probolinggo, ${now.getDate()} ${BULAN[now.getMonth()]} ${now.getFullYear()}`;

  function handlePrint() {
    setPrinting(true);
    setTimeout(() => {
      window.print();
      setTimeout(() => setPrinting(false), 500);
    }, 300);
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

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 6mm; }
          body * { visibility: hidden !important; }
          #kartu-print-area, #kartu-print-area * { visibility: visible !important; }
          #kartu-print-area {
            position: fixed; inset: 0; z-index: 99999; background: white;
            display: grid !important;
            grid-template-columns: repeat(3, 1fr) !important;
            gap: 5mm !important;
            padding: 3mm !important;
            align-content: start !important;
          }
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="space-y-4 fade-in no-print">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-id-card text-blue-500" /> Kartu Ujian Siswa
            </h1>
            <p className="text-slate-500 text-sm">Generate dan cetak kartu ujian — 3 kartu per baris (A4 Landscape)</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => setShowConfig(v => !v)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-all">
              <i className="fas fa-cog" /> Pengaturan
            </button>
            <button onClick={handlePrint} disabled={filtered.length === 0 || printing}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50 transition-all">
              <i className={`fas ${printing ? 'fa-circle-notch fa-spin' : 'fa-print'}`} />
              {printing ? 'Menyiapkan...' : `Cetak ${filtered.length} Kartu`}
            </button>
          </div>
        </div>

        {/* Pengaturan */}
        {showConfig && (
          <div className="dash-card p-5 space-y-4">
            <h3 className="font-bold text-slate-700 flex items-center gap-2 text-sm">
              <i className="fas fa-cog text-slate-400" /> Pengaturan Kartu Ujian
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { key: 'nama_ujian',   label: 'Nama Ujian',           placeholder: 'PSAJ' },
                { key: 'tahun_ajaran', label: 'Tahun Ajaran',         placeholder: '2025/2026' },
                { key: 'nama_kepsek',  label: 'Nama Kepala Sekolah',  placeholder: 'Drs. H. Ahmad, M.Pd' },
                { key: 'nip_kepsek',   label: 'NIP Kepala Sekolah',   placeholder: '196501011990031005' },
              ].map(f => (
                <div key={f.key}>
                  <label className="block text-sm font-semibold text-slate-600 mb-1">{f.label}</label>
                  <input type="text"
                    value={config[f.key as keyof KepsekConfig]}
                    onChange={e => setConfig(c => ({ ...c, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                    className="input-modern"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              ))}
            </div>

            {/* Upload TTD / Barcode */}
            <div>
              <label className="block text-sm font-semibold text-slate-600 mb-2">
                Tanda Tangan / Barcode Digital Kepala Sekolah
              </label>
              <div className="flex items-center gap-4 flex-wrap">
                {ttdUrl ? (
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={ttdUrl} alt="TTD" className="h-16 object-contain border border-slate-200 rounded-lg p-1 bg-white" />
                    <div className="flex flex-col gap-1">
                      <span className="text-xs text-green-600 font-semibold flex items-center gap-1">
                        <i className="fas fa-check-circle" /> TTD/Barcode tersimpan
                      </span>
                      <button onClick={() => { setTtdUrl(''); localStorage.removeItem('kartu_ttd_url'); }}
                        className="text-xs text-red-500 hover:underline">Hapus</button>
                    </div>
                  </div>
                ) : (
                  <label className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-dashed cursor-pointer transition-all text-sm font-semibold
                    ${uploadingTtd ? 'border-blue-300 bg-blue-50 text-blue-500' : 'border-slate-300 text-slate-500 hover:border-blue-400 hover:bg-blue-50'}`}>
                    {uploadingTtd
                      ? <><i className="fas fa-circle-notch fa-spin" /> Mengupload...</>
                      : <><i className="fas fa-signature" /> Upload TTD / Barcode (PNG/JPG)</>}
                    <input ref={ttdFileRef} type="file" accept="image/*" className="hidden"
                      onChange={handleUploadTtd} disabled={uploadingTtd} />
                  </label>
                )}
                <p className="text-xs text-slate-400">
                  Upload gambar tanda tangan atau barcode digital kepala sekolah.<br />
                  Akan otomatis tampil di setiap kartu ujian saat dicetak.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Filter Kelas */}
        <div className="dash-card p-4 flex items-center gap-3 flex-wrap">
          <label className="text-sm font-semibold text-slate-600">Filter Kelas:</label>
          <select value={filterKelas} onChange={e => setFilterKelas(e.target.value)} className="input-modern w-48 text-sm">
            <option value="">Semua Kelas ({students.length} siswa)</option>
            {listKelas.map(k => (
              <option key={k} value={k}>{k} ({students.filter(s => s.kelas === k).length} siswa)</option>
            ))}
          </select>
          <span className="text-xs text-blue-600 font-semibold">
            <i className="fas fa-info-circle mr-1" />
            {filtered.length} kartu · {Math.ceil(filtered.length / 3)} halaman A4
          </span>
        </div>

        {/* Preview Grid — 3 kolom */}
        {loading ? (
          <div className="dash-card p-12 text-center text-slate-400">
            <i className="fas fa-circle-notch fa-spin text-3xl mb-3 block" />Memuat data siswa...
          </div>
        ) : filtered.length === 0 ? (
          <div className="dash-card p-12 text-center text-slate-400">
            <i className="fas fa-id-card text-5xl mb-3 block opacity-30" />
            <p>Belum ada siswa aktif</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.slice(0, 3).map(s => (
                <KartuCard key={s.user_id} student={s} config={config} tglStr={tglStr} ttdUrl={ttdUrl} preview />
              ))}
            </div>
            {filtered.length > 3 && (
              <p className="text-xs text-slate-400 text-center">
                Menampilkan 3 preview dari {filtered.length} kartu. Klik Cetak untuk mencetak semua.
              </p>
            )}
          </>
        )}
      </div>

      {/* Area Print */}
      <div id="kartu-print-area">
        {filtered.map(s => (
          <KartuCard key={s.user_id} student={s} config={config} tglStr={tglStr} ttdUrl={ttdUrl} preview={false} />
        ))}
      </div>
    </>
  );
}

// ── Komponen Kartu Ujian ──────────────────────────────────────────
function KartuCard({ student, config, tglStr, ttdUrl, preview }: {
  student: Student;
  config: KepsekConfig;
  tglStr: string;
  ttdUrl: string;
  preview: boolean;
}) {
  const fs = preview ? { title: '11px', body: '10px', small: '8.5px', tiny: '7.5px' }
                     : { title: '9px',  body: '8.5px', small: '7.5px', tiny: '7px'  };

  return (
    <div style={{
      border: '1.5px solid #1e3a8a',
      borderRadius: preview ? '10px' : '5px',
      overflow: 'hidden',
      background: 'white',
      fontFamily: 'Arial, sans-serif',
      boxShadow: preview ? '0 2px 8px rgba(0,0,0,0.08)' : 'none',
      pageBreakInside: 'avoid',
      breakInside: 'avoid',
    }}>

      {/* ── HEADER ── */}
      <div style={{
        background: 'linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 100%)',
        padding: preview ? '8px 12px' : '6px 10px',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
      }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={config.app_logo} alt="Logo"
          style={{ width: preview ? 38 : 32, height: preview ? 38 : 32, objectFit: 'contain', flexShrink: 0 }} />
        <div>
          <div style={{ color: 'white', fontWeight: 'bold', fontSize: fs.title, lineHeight: 1.3 }}>
            KARTU UJIAN {config.nama_ujian.toUpperCase()}
          </div>
          <div style={{ color: '#bfdbfe', fontSize: fs.body, fontWeight: 'bold', lineHeight: 1.3 }}>
            {config.nama_sekolah}
          </div>
          <div style={{ color: '#93c5fd', fontSize: fs.small, lineHeight: 1.3 }}>
            Tahun Ajaran {config.tahun_ajaran}
          </div>
        </div>
      </div>

      {/* ── BODY: Data siswa (atas) ── */}
      <div style={{ padding: preview ? '10px 14px' : '8px 10px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {[
              ['Nama',     student.nama],
              ['Kelas',    student.kelas],
              ['ID',       student.user_id],
              ['Password', student.nis || student.user_id],
            ].map(([label, value]) => (
              <tr key={label}>
                <td style={{ fontSize: fs.body, color: '#64748b', paddingBottom: '3px', width: '28%', verticalAlign: 'top' }}>{label}</td>
                <td style={{ fontSize: fs.body, color: '#64748b', paddingBottom: '3px', width: '3%' }}>:</td>
                <td style={{
                  fontSize: fs.body, paddingBottom: '3px',
                  fontWeight: label === 'Nama' ? 'bold' : 'normal',
                  color: label === 'Password' ? '#1d4ed8' : '#1e293b',
                  fontFamily: label === 'ID' || label === 'Password' ? 'monospace' : 'Arial',
                  wordBreak: 'break-all',
                }}>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── PENGESAHAN: Foto kiri | Kepsek kanan ── */}
      <div style={{
        borderTop: '1px dashed #cbd5e1',
        padding: preview ? '8px 14px' : '6px 10px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        gap: '8px',
      }}>
        {/* Kiri: Foto */}
        <div style={{
          width: preview ? '56px' : '46px',
          height: preview ? '72px' : '58px',
          border: '1.5px solid #cbd5e1',
          borderRadius: '4px',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          background: '#f8fafc', flexShrink: 0,
        }}>
          <i className="fas fa-user" style={{ fontSize: preview ? '20px' : '16px', color: '#cbd5e1' }} />
          <span style={{ fontSize: '7px', color: '#94a3b8', marginTop: '3px' }}>Foto 3×4</span>
        </div>

        {/* Kanan: Pengesahan Kepsek */}
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <div style={{ fontSize: fs.small, color: '#64748b', marginBottom: '1px' }}>{tglStr}</div>
          <div style={{ fontSize: fs.small, color: '#64748b', marginBottom: preview ? '4px' : '3px' }}>Kepala Sekolah,</div>
          {ttdUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ttdUrl} alt="TTD" style={{
              width: preview ? '80px' : '65px',
              height: preview ? '40px' : '32px',
              objectFit: 'contain', display: 'block', margin: '0 auto 3px',
            }} />
          ) : (
            <div style={{
              width: preview ? '80px' : '65px', height: preview ? '40px' : '32px',
              border: '1px dashed #94a3b8', borderRadius: '3px', background: '#f8fafc',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 3px',
            }}>
              <span style={{ fontSize: '6.5px', color: '#94a3b8' }}>Ttd & Cap</span>
            </div>
          )}
          <div style={{
            fontSize: fs.body, fontWeight: 'bold', color: '#1e293b',
            borderTop: '1px solid #334155', paddingTop: '2px',
            minWidth: preview ? '110px' : '90px',
          }}>
            {config.nama_kepsek || 'Nama Kepala Sekolah'}
          </div>
          {config.nip_kepsek && (
            <div style={{ fontSize: fs.small, color: '#64748b', fontFamily: 'monospace' }}>
              NIP. {config.nip_kepsek}
            </div>
          )}
        </div>
      </div>

      {/* ── FOOTER STRIP ── */}
      <div style={{
        background: '#f1f5f9',
        borderTop: '1px solid #e2e8f0',
        padding: preview ? '3px 12px' : '2px 10px',
        display: 'flex',
        justifyContent: 'space-between',
      }}>
        <span style={{ fontSize: fs.tiny, color: '#94a3b8' }}>{config.nama_ujian} · {config.tahun_ajaran}</span>
        <span style={{ fontSize: fs.tiny, color: '#1d4ed8', fontWeight: 'bold', fontFamily: 'monospace' }}>{student.user_id}</span>
      </div>
    </div>
  );
}
