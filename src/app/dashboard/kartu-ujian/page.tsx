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
  const [savingConfig, setSavingConfig] = useState(false);
  const [savedConfig, setSavedConfig]   = useState(false);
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
    const savedTtdLocal = localStorage.getItem('kartu_ttd_url') || '';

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
        if (savedTtdLocal && !cfg.config?.kartu_ttd_url) {
          setTtdUrl(savedTtdLocal);
        }
        if (cfg.config) {
          const savedTtdServer = String(cfg.config.kartu_ttd_url || '');
          const activeTtd = savedTtdServer || savedTtdLocal;
          if (activeTtd) {
            setTtdUrl(activeTtd);
            localStorage.setItem('kartu_ttd_url', activeTtd);
          }

          setConfig(c => ({
            ...c,
            nama_sekolah: cfg.config.app_name || c.nama_sekolah,
            app_logo: cfg.config.app_logo || c.app_logo,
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

  async function handleSaveConfig() {
    if (!session) return;
    setSavingConfig(true);
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminID: session.userID,
          token: session.token,
          updates: {
            nama_kepsek: config.nama_kepsek,
            nip_kepsek: config.nip_kepsek,
            nama_ujian: config.nama_ujian,
            tahun_ajaran: config.tahun_ajaran,
            kartu_ttd_url: ttdUrl,
          },
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal menyimpan pengaturan.');
        return;
      }

      if (ttdUrl) {
        localStorage.setItem('kartu_ttd_url', ttdUrl);
      } else {
        localStorage.removeItem('kartu_ttd_url');
      }
      setSavedConfig(true);
      setTimeout(() => setSavedConfig(false), 2500);
    } catch {
      alert('Terjadi kesalahan saat menyimpan pengaturan.');
    } finally {
      setSavingConfig(false);
    }
  }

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
        #kartu-print-area { display: none; }
        @media print {
          @page { size: A4 landscape; margin: 1cm; }
          html, body { margin: 0; padding: 0; }
          body {
            background: #ffffff !important;
            -webkit-print-color-adjust: economy;
            print-color-adjust: economy;
          }
          body * { visibility: hidden !important; }
          #kartu-print-area, #kartu-print-area * { visibility: visible !important; }
          #kartu-print-area {
            display: grid !important;
            grid-template-columns: repeat(3, 9cm) !important;
            grid-auto-rows: 5.8cm !important;
            column-gap: 0.35cm !important;
            row-gap: 0.4cm !important;
            justify-content: start !important;
            align-content: start !important;
            position: static !important;
            width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
            overflow: visible !important;
          }
          #kartu-print-area > * {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          #kartu-print-area,
          #kartu-print-area * {
            color: #000 !important;
            border-color: #000 !important;
            box-shadow: none !important;
            text-shadow: none !important;
            background-image: none !important;
          }
          #kartu-print-area .kartu-card {
            width: 9cm !important;
            height: 5.8cm !important;
            border: 1px solid #000 !important;
            border-radius: 0 !important;
            background: #fff !important;
          }
          #kartu-print-area .kartu-header,
          #kartu-print-area .kartu-footer,
          #kartu-print-area .kartu-photo,
          #kartu-print-area .kartu-ttd-placeholder {
            background: #fff !important;
          }
          #kartu-print-area .kartu-header { border-bottom: 1px solid #000 !important; }
          #kartu-print-area .kartu-footer { border-top: 1px solid #000 !important; }
          #kartu-print-area img { filter: grayscale(100%) contrast(110%) !important; }
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="space-y-4 fade-in no-print">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-id-card text-blue-500" /> Kartu Login Siswa
            </h1>
            <p className="text-slate-500 text-sm">Generate dan cetak kartu login siswa - 3 kartu per baris (A4 Landscape)</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => setShowConfig(v => !v)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-all">
              <i className="fas fa-cog" /> Pengaturan
            </button>
            <button onClick={handlePrint} disabled={filtered.length === 0 || printing}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50 transition-all">
              <i className={`fas ${printing ? 'fa-circle-notch fa-spin' : 'fa-print'}`} />
              {printing ? 'Menyiapkan...' : `Cetak ${filtered.length} Kartu Login`}
            </button>
          </div>
        </div>

        {/* Pengaturan */}
        {showConfig && (
          <div className="dash-card p-5 space-y-4">
            <h3 className="font-bold text-slate-700 flex items-center gap-2 text-sm">
              <i className="fas fa-cog text-slate-400" /> Pengaturan Kartu Login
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
                  Akan otomatis tampil di setiap kartu login saat dicetak.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <button
                onClick={handleSaveConfig}
                disabled={savingConfig}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-semibold text-sm hover:bg-emerald-700 disabled:opacity-50 transition-all"
              >
                <i className={`fas ${savingConfig ? 'fa-circle-notch fa-spin' : 'fa-save'}`} />
                {savingConfig ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
              {savedConfig && (
                <span className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                  <i className="fas fa-check-circle" />
                  Pengaturan kartu login berhasil disimpan.
                </span>
              )}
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
            {filtered.length} kartu login - {Math.ceil(filtered.length / 9)} halaman A4
          </span>
        </div>

        {/* Preview Grid - seluruh siswa */}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map(s => (
              <KartuCard key={s.user_id} student={s} config={config} tglStr={tglStr} ttdUrl={ttdUrl} preview />
            ))}
          </div>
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
  const fs = preview
    ? { title: '11px', body: '10px', small: '8.5px', tiny: '7.5px' }
    : { title: '8px', body: '7px', small: '6px', tiny: '5.5px' };

  const metrics = preview
    ? {
        headerPadding: '8px 12px',
        bodyPadding: '10px 14px',
        signPadding: '8px 14px',
        footerPadding: '3px 12px',
        logoSize: 38,
        photoWidth: '56px',
        photoHeight: '72px',
        signWidth: '80px',
        signHeight: '40px',
        signMinWidth: '110px',
      }
    : {
        headerPadding: '4px 6px',
        bodyPadding: '4px 6px',
        signPadding: '3px 6px',
        footerPadding: '2px 6px',
        logoSize: 22,
        photoWidth: '30px',
        photoHeight: '38px',
        signWidth: '46px',
        signHeight: '22px',
        signMinWidth: '64px',
      };

  return (
    <div
      className="kartu-card"
      style={{
        border: '1.5px solid #1e3a8a',
        borderRadius: preview ? '10px' : '5px',
        overflow: 'hidden',
        background: 'white',
        fontFamily: 'Arial, sans-serif',
        boxShadow: preview ? '0 2px 8px rgba(0,0,0,0.08)' : 'none',
        pageBreakInside: 'avoid',
        breakInside: 'avoid',
        width: preview ? '100%' : '9cm',
        height: preview ? 'auto' : '5.8cm',
        display: 'flex',
        flexDirection: 'column',
      }}
    >

      {/* ── HEADER ── */}
      <div className="kartu-header" style={{
        background: 'linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 100%)',
        padding: metrics.headerPadding,
        display: 'flex',
        alignItems: 'center',
        gap: preview ? '8px' : '4px',
      }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={config.app_logo} alt="Logo"
          style={{ width: metrics.logoSize, height: metrics.logoSize, objectFit: 'contain', flexShrink: 0 }} />
        <div>
          <div style={{ color: 'white', fontWeight: 'bold', fontSize: fs.title, lineHeight: 1.3 }}>
            KARTU LOGIN {config.nama_ujian.toUpperCase()}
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
      <div style={{ padding: metrics.bodyPadding, flexGrow: 1 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {[
              ['Nama',     student.nama],
              ['Kelas',    student.kelas],
              ['User ID',  student.user_id],
              ['Password', student.password || student.nis || student.user_id],
            ].map(([label, value]) => (
              <tr key={label}>
                <td style={{ fontSize: fs.body, color: '#64748b', paddingBottom: preview ? '3px' : '1px', width: '30%', verticalAlign: 'top' }}>{label}</td>
                <td style={{ fontSize: fs.body, color: '#64748b', paddingBottom: preview ? '3px' : '1px', width: '3%' }}>:</td>
                <td style={{
                  fontSize: fs.body, paddingBottom: preview ? '3px' : '1px',
                  fontWeight: label === 'Nama' ? 'bold' : 'normal',
                  color: label === 'Password' ? '#1d4ed8' : '#1e293b',
                  fontFamily: label === 'User ID' || label === 'Password' ? 'monospace' : 'Arial',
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
        padding: metrics.signPadding,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        gap: preview ? '8px' : '4px',
      }}>
        {/* Kiri: Foto */}
        <div className="kartu-photo" style={{
          width: metrics.photoWidth,
          height: metrics.photoHeight,
          border: '1.5px solid #cbd5e1',
          borderRadius: '4px',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          background: '#f8fafc', flexShrink: 0,
        }}>
          <i className="fas fa-user" style={{ fontSize: preview ? '20px' : '12px', color: '#cbd5e1' }} />
          <span style={{ fontSize: preview ? '7px' : '5px', color: '#94a3b8', marginTop: '2px' }}>Foto 3x4</span>
        </div>

        {/* Kanan: Pengesahan Kepsek */}
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <div style={{ fontSize: fs.small, color: '#64748b', marginBottom: '1px' }}>{tglStr}</div>
          <div style={{ fontSize: fs.small, color: '#64748b', marginBottom: preview ? '4px' : '2px' }}>Kepala Sekolah,</div>
          {ttdUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ttdUrl} alt="TTD" style={{
              width: metrics.signWidth,
              height: metrics.signHeight,
              objectFit: 'contain', display: 'block', margin: '0 auto 2px',
            }} />
          ) : (
            <div className="kartu-ttd-placeholder" style={{
              width: metrics.signWidth, height: metrics.signHeight,
              border: '1px dashed #94a3b8', borderRadius: '3px', background: '#f8fafc',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 2px',
            }}>
              <span style={{ fontSize: preview ? '6.5px' : '5px', color: '#94a3b8' }}>Ttd & Cap</span>
            </div>
          )}
          <div style={{
            fontSize: fs.body, fontWeight: 'bold', color: '#1e293b',
            borderTop: '1px solid #334155', paddingTop: '1px',
            minWidth: metrics.signMinWidth,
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
      <div className="kartu-footer" style={{
        background: '#f1f5f9',
        borderTop: '1px solid #e2e8f0',
        padding: metrics.footerPadding,
        display: 'flex',
        justifyContent: 'space-between',
      }}>
        <span style={{ fontSize: fs.tiny, color: '#94a3b8' }}>{config.nama_ujian} - {config.tahun_ajaran}</span>
        <span style={{ fontSize: fs.tiny, color: '#1d4ed8', fontWeight: 'bold', fontFamily: 'monospace' }}>{student.user_id}</span>
      </div>
    </div>
  );
}

