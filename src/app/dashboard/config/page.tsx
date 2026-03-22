'use client';
// src/app/dashboard/config/page.tsx — Konfigurasi Aplikasi (Admin only)

import { useEffect, useState } from 'react';
import { SessionUser } from '@/types';

interface ConfigForm {
  app_name: string;
  app_subtitle: string;
  app_logo: string;
  app_background: string;
  show_exam_result: string;
}

export default function ConfigPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [config, setConfig] = useState<ConfigForm>({
    app_name: '', app_subtitle: '', app_logo: '', app_background: '', show_exam_result: 'true',
  });
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [newKelas, setNewKelas] = useState('');
  const [newMapel, setNewMapel] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    setSession(JSON.parse(raw));

    async function loadConfig() {
      try {
        const res = await fetch('/api/config');
        const d = await res.json();
        if (d.config) setConfig(c => ({ ...c, ...d.config }));
        setListKelas(d.listKelas || []);
        setListMapel(d.listMapel || []);
      } catch {
        setListKelas([]);
        setListMapel([]);
      }
    }

    void loadConfig();
  }, []);

  async function save() {
    if (!session) return;
    setSaving(true);
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminID: session.userID, token: session.token,
        updates: config,
        listKelas, listMapel,
      }),
    });
    const data = await res.json();
    if (data.success) { setSaved(true); setTimeout(() => setSaved(false), 3000); }
    else alert(data.message);
    setSaving(false);
  }

  if (session?.role !== 'Admin') return (
    <div className="flex items-center justify-center h-64">
      <div className="text-center text-slate-400">
        <i className="fas fa-lock text-5xl mb-3 block" />Halaman ini hanya untuk Admin.
      </div>
    </div>
  );

  return (
    <div className="space-y-3 fade-in max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-800 font-heading">Konfigurasi Aplikasi</h1>
        <p className="text-slate-500 text-sm">Atur tampilan dan data master aplikasi ujian</p>
      </div>

      {/* App config */}
      <div className="dash-card p-4 space-y-3">
        <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 border-b border-slate-100 pb-3">
          <i className="fas fa-palette text-blue-500" /> Tampilan Aplikasi
        </h2>

        {[
          { key: 'app_name', label: 'Nama Aplikasi', placeholder: 'Contoh: PSAJ SMANSASIH' },
          { key: 'app_subtitle', label: 'Subtitle', placeholder: 'Contoh: Sistem Ujian Online Terintegrasi' },
          { key: 'app_logo', label: 'URL Logo', placeholder: 'https://...' },
          { key: 'app_background', label: 'URL Background Login', placeholder: 'https://...' },
        ].map(field => (
          <div key={field.key}>
            <label className="block text-sm font-semibold text-slate-600 mb-1">{field.label}</label>
            <input
              type="text"
              value={config[field.key as keyof ConfigForm]}
              onChange={e => setConfig(c => ({ ...c, [field.key]: e.target.value }))}
              className="input-modern"
              placeholder={field.placeholder}
              style={{ userSelect: 'text' } as React.CSSProperties}
            />
          </div>
        ))}

        <div>
          <label className="block text-sm font-semibold text-slate-600 mb-2">Tampilkan Nilai ke Siswa</label>
          <div className="flex gap-4">
            {[{ val: 'true', label: 'Ya, tampilkan nilai' }, { val: 'false', label: 'Tidak, sembunyikan nilai' }].map(opt => (
              <label key={opt.val} className="flex items-center gap-2 cursor-pointer">
                <input type="radio" name="show_result" value={opt.val}
                  checked={config.show_exam_result === opt.val}
                  onChange={() => setConfig(c => ({ ...c, show_exam_result: opt.val }))} />
                <span className="text-sm text-slate-600">{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Master Data */}
      <div className="dash-card p-4 space-y-3">
        <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 border-b border-slate-100 pb-3">
          <i className="fas fa-database text-purple-500" /> Master Data
        </h2>

        <div className="grid sm:grid-cols-2 gap-6">
          {/* Kelas */}
          <div>
            <label className="block text-sm font-semibold text-slate-600 mb-2">Daftar Kelas</label>
            <div className="flex flex-wrap gap-2 mb-3 min-h-[40px] p-2 bg-slate-50 rounded-xl border border-slate-200">
              {listKelas.map(k => (
                <span key={k} className="inline-flex items-center gap-1 bg-blue-100 text-blue-700 text-xs font-semibold px-2 py-1 rounded-lg">
                  {k}
                  <button onClick={() => setListKelas(l => l.filter(x => x !== k))} className="hover:text-red-500 ml-1">×</button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text" value={newKelas} onChange={e => setNewKelas(e.target.value)}
                placeholder="Tambah kelas baru..."
                className="input-modern flex-1 text-sm"
                style={{ userSelect: 'text' } as React.CSSProperties}
                onKeyDown={e => { if (e.key === 'Enter' && newKelas.trim()) { setListKelas(l => [...l, newKelas.trim()]); setNewKelas(''); }}}
              />
              <button
                onClick={() => { if (newKelas.trim()) { setListKelas(l => [...l, newKelas.trim()]); setNewKelas(''); }}}
                className="btn-primary px-3 text-sm">
                <i className="fas fa-plus" />
              </button>
            </div>
          </div>

          {/* Mapel */}
          <div>
            <label className="block text-sm font-semibold text-slate-600 mb-2">Daftar Mata Pelajaran</label>
            <div className="flex flex-wrap gap-2 mb-3 min-h-[40px] p-2 bg-slate-50 rounded-xl border border-slate-200">
              {listMapel.map(m => (
                <span key={m} className="inline-flex items-center gap-1 bg-purple-100 text-purple-700 text-xs font-semibold px-2 py-1 rounded-lg">
                  {m}
                  <button onClick={() => setListMapel(l => l.filter(x => x !== m))} className="hover:text-red-500 ml-1">×</button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text" value={newMapel} onChange={e => setNewMapel(e.target.value)}
                placeholder="Tambah mapel baru..."
                className="input-modern flex-1 text-sm"
                style={{ userSelect: 'text' } as React.CSSProperties}
                onKeyDown={e => { if (e.key === 'Enter' && newMapel.trim()) { setListMapel(l => [...l, newMapel.trim()]); setNewMapel(''); }}}
              />
              <button
                onClick={() => { if (newMapel.trim()) { setListMapel(l => [...l, newMapel.trim()]); setNewMapel(''); }}}
                className="btn-primary px-3 text-sm">
                <i className="fas fa-plus" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Save button */}
      <div className="flex items-center gap-4">
        <button onClick={save} disabled={saving}
          className="btn-primary px-8 py-3 rounded-xl flex items-center gap-2 disabled:opacity-50 text-base">
          {saving ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</> : <><i className="fas fa-save" /> Simpan Konfigurasi</>}
        </button>
        {saved && (
          <span className="text-green-600 font-semibold flex items-center gap-2 fade-in">
            <i className="fas fa-check-circle" /> Tersimpan!
          </span>
        )}
      </div>
    </div>
  );
}
