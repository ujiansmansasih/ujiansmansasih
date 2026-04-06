'use client';

import { useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { parseGuruScopes } from '@/lib/guru-scope';
import { buildJenjangClassOptions, toJenjangClassLabel } from '@/lib/class-utils';

type KisiKisiItem = {
  kisi_id: string;
  subject: string;
  kelas: string;
  tujuan_pembelajaran: string;
  materi_pokok: string;
  indikator_soal: string;
  soal: string;
  opsi_jawaban: string;
  kunci_jawaban: string;
  level_kognitif: string;
  bentuk_soal: string;
  nomor_soal: string;
  bobot: number;
  catatan: string;
  created_by: string;
  created_by_name?: string;
  updated_at: string;
};

type FormState = {
  subject: string;
  kelas: string;
  tujuanPembelajaran: string;
  materiPokok: string;
  indikatorSoal: string;
  soal: string;
  opsiJawaban: string;
  kunciJawaban: string;
  levelKognitif: string;
  bentukSoal: string;
  nomorSoal: string;
  bobot: string;
  catatan: string;
};

const EMPTY_FORM: FormState = {
  subject: '',
  kelas: '',
  tujuanPembelajaran: '',
  materiPokok: '',
  indikatorSoal: '',
  soal: '',
  opsiJawaban: '',
  kunciJawaban: '',
  levelKognitif: 'C1',
  bentukSoal: 'PG',
  nomorSoal: '',
  bobot: '0',
  catatan: '',
};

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
      // fallback split
    }
    return uniq(text.split(','));
  }
  return [];
}

export default function KisiKisiPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [items, setItems] = useState<KisiKisiItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [normalizingJenjang, setNormalizingJenjang] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [filterSubject, setFilterSubject] = useState('');
  const [filterKelas, setFilterKelas] = useState('');

  const scopes = useMemo(() => parseGuruScopes(session?.kelas || ''), [session?.kelas]);

  const scopeSubjects = useMemo(
    () => Array.from(new Set(scopes.map(scope => scope.subject))),
    [scopes]
  );
  const scopeClasses = useMemo(
    () => Array.from(new Set(scopes.flatMap(scope => scope.kelas))),
    [scopes]
  );

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    async function loadConfigAndData() {
      try {
        const cfgRes = await fetch('/api/config');
        const cfg = await cfgRes.json();
        let nextMapel = normalizeStringList(cfg.listMapel);
        let nextKelas = normalizeStringList(cfg.listKelas);

        if (s.role === 'Guru') {
          if (scopeSubjects.length === 0) {
            nextMapel = [];
          }
          if (scopeSubjects.length > 0) {
            const allowMapel = new Set(scopeSubjects.map(v => v.toLowerCase()));
            nextMapel = nextMapel.filter(v => allowMapel.has(v.toLowerCase()));
            if (nextMapel.length === 0) nextMapel = [...scopeSubjects];
          }
          if (scopeClasses.length > 0) {
            const scopeJenjang = buildJenjangClassOptions(scopeClasses);
            const configJenjang = buildJenjangClassOptions(nextKelas);
            const allowKelas = new Set(scopeJenjang.map(v => v.toLowerCase()));
            nextKelas = configJenjang.filter(v => allowKelas.has(v.toLowerCase()));
            if (nextKelas.length === 0) nextKelas = [...scopeJenjang];
          }
        }

        // Kisi-kisi diterapkan per jenjang kelas (X/XI/XII), bukan per rombel.
        nextKelas = buildJenjangClassOptions(nextKelas);

        setListMapel(nextMapel);
        setListKelas(nextKelas);
        setForm(prev => ({
          ...prev,
          subject: prev.subject || nextMapel[0] || '',
          kelas: prev.kelas || nextKelas[0] || '',
        }));
        // Default tampilkan semua data agar item yang sudah tersimpan
        // tidak tersembunyi oleh filter mapel/kelas pertama.
        setFilterSubject('');
        setFilterKelas('');
      } catch {
        setListMapel([]);
        setListKelas([]);
      }
    }

    void loadConfigAndData();
  }, [scopeClasses, scopeSubjects]);

  useEffect(() => {
    if (!session) return;
    void loadItems(session, filterSubject, filterKelas);
  }, [session, filterSubject, filterKelas]);

  async function loadItems(s: SessionUser, subject: string, kelas: string) {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        userID: s.userID,
        token: s.token,
        subject,
        kelas,
      });
      const res = await fetch(`/api/kisi-kisi?${params}`);
      const data = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  function resetForm() {
    setEditingId('');
    setForm({
      ...EMPTY_FORM,
      subject: listMapel[0] || '',
      kelas: listKelas[0] || '',
    });
  }

  function startEdit(item: KisiKisiItem) {
    setEditingId(item.kisi_id);
    setForm({
      subject: item.subject || '',
      kelas: toJenjangClassLabel(item.kelas || ''),
      tujuanPembelajaran: item.tujuan_pembelajaran || '',
      materiPokok: item.materi_pokok || '',
      indikatorSoal: item.indikator_soal || '',
      soal: item.soal || '',
      opsiJawaban: item.opsi_jawaban || '',
      kunciJawaban: item.kunci_jawaban || '',
      levelKognitif: item.level_kognitif || 'C1',
      bentukSoal: item.bentuk_soal || 'PG',
      nomorSoal: item.nomor_soal || '',
      bobot: String(item.bobot ?? 0),
      catatan: item.catatan || '',
    });
  }

  async function saveKisiKisi() {
    if (!session) return;
    if (!form.subject || !form.kelas || !form.tujuanPembelajaran || !form.materiPokok || !form.indikatorSoal || !form.soal) {
      alert('Subject, kelas, tujuan, materi, indikator, dan soal wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        userID: session.userID,
        token: session.token,
        kisiId: editingId,
        ...form,
      };
      const res = await fetch('/api/kisi-kisi', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal menyimpan kisi-kisi.');
        return;
      }
      resetForm();
      await loadItems(session, filterSubject, filterKelas);
    } catch {
      alert('Terjadi kesalahan saat menyimpan kisi-kisi.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteKisiKisi(kisiId: string) {
    if (!session) return;
    if (!confirm('Hapus data kisi-kisi ini?')) return;
    const res = await fetch('/api/kisi-kisi', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userID: session.userID,
        token: session.token,
        kisiId,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      alert(data.message || 'Gagal menghapus kisi-kisi.');
      return;
    }
    await loadItems(session, filterSubject, filterKelas);
  }

  async function downloadKisiKisiDoc() {
    if (!session) return;
    if (!filterSubject || !filterKelas) {
      alert('Pilih filter Mata Pelajaran dan Kelas terlebih dahulu.');
      return;
    }

    setDownloading(true);
    try {
      const res = await fetch('/api/kisi-kisi/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          subject: filterSubject,
          kelas: filterKelas,
        }),
      });

      if (!res.ok) {
        let message = 'Gagal mendownload dokumen.';
        try {
          const data = await res.json();
          message = data.message || data.error || message;
        } catch {
          // ignore json parse fail
        }
        alert(message);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const contentDisposition = res.headers.get('content-disposition') || '';
      const match = contentDisposition.match(/filename="([^"]+)"/i);
      const filename = match?.[1] || `kisi-kisi_${filterSubject}_${filterKelas}.docx`;

      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('Terjadi kesalahan saat mendownload dokumen.');
    } finally {
      setDownloading(false);
    }
  }

  async function normalizeKelasJenjangNow() {
    if (!session || session.role !== 'Admin') return;
    if (!confirm('Normalisasi kelas kisi-kisi ke jenjang (X/XI/XII) sekarang?')) return;

    setNormalizingJenjang(true);
    try {
      const res = await fetch('/api/kisi-kisi/normalize-jenjang', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal normalisasi kelas jenjang.');
        return;
      }

      const normalized = Number(data.normalized || 0);
      const failed = Number(data.failed || 0);
      const totalRows = Number(data.totalRows || 0);
      alert(
        failed > 0
          ? `Normalisasi selesai sebagian.\nTotal: ${totalRows}\nBerhasil: ${normalized}\nGagal: ${failed}`
          : `Normalisasi berhasil.\nTotal: ${totalRows}\nDiperbarui: ${normalized}`
      );
      await loadItems(session, filterSubject, filterKelas);
    } catch {
      alert('Terjadi kesalahan saat normalisasi kelas jenjang.');
    } finally {
      setNormalizingJenjang(false);
    }
  }

  if (!session) {
    return (
      <div className="min-h-[30vh] flex items-center justify-center">
        <i className="fas fa-circle-notch fa-spin text-blue-500 text-2xl" />
      </div>
    );
  }

  if (session.role === 'Siswa') {
    return (
      <div className="dash-card p-6 text-center text-slate-500">
        Menu ini hanya untuk Admin, Kepala Sekolah, dan Guru.
      </div>
    );
  }

  const isKepalaSekolah = session.role === 'Kepala Sekolah';

  return (
    <div className="space-y-4 sm:space-y-5 fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading">Kartu dan Kisi-Kisi Soal</h1>
          <p className="text-slate-500 text-sm">
            {isKepalaSekolah
              ? 'Menampilkan hasil input Kartu dan Kisi-Kisi Soal oleh Guru untuk supervisi Kepala Sekolah.'
              : 'Input Kartu dan Kisi-Kisi Soal berdasarkan mapel dan kelas assignment admin.'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {session.role === 'Admin' && (
            <button
              onClick={normalizeKelasJenjangNow}
              disabled={normalizingJenjang}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 px-3 py-1.5 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
              title="Normalisasi kelas kisi-kisi menjadi jenjang X/XI/XII"
            >
              {normalizingJenjang ? <i className="fas fa-circle-notch fa-spin" /> : <i className="fas fa-wand-magic-sparkles" />}
              {normalizingJenjang ? 'Normalisasi...' : 'Normalisasi Jenjang'}
            </button>
          )}
          <span className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 px-3 py-1.5 text-xs font-semibold">
            <i className="fas fa-layer-group" />
            {items.length} Data
          </span>
        </div>
      </div>

      {!isKepalaSekolah && (
        <div className="dash-card p-4 sm:p-5 space-y-3">
          <h2 className="font-bold text-slate-700 text-sm font-heading flex items-center gap-2">
            <i className="fas fa-pen-to-square text-blue-500" />
            {editingId ? 'Edit Kartu dan Kisi-Kisi Soal' : 'Tambah Kartu dan Kisi-Kisi Soal'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Mata Pelajaran</label>
              <select
                value={form.subject}
                onChange={e => setForm(prev => ({ ...prev, subject: e.target.value }))}
                className="input-modern"
              >
                <option value="">Pilih Mapel</option>
                {listMapel.map(mapel => <option key={mapel} value={mapel}>{mapel}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Kelas</label>
              <select
                value={form.kelas}
                onChange={e => setForm(prev => ({ ...prev, kelas: e.target.value }))}
                className="input-modern"
              >
                <option value="">Pilih Kelas</option>
                {listKelas.map(kelas => <option key={kelas} value={kelas}>{kelas}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Tujuan Pembelajaran</label>
              <textarea
                value={form.tujuanPembelajaran}
                onChange={e => setForm(prev => ({ ...prev, tujuanPembelajaran: e.target.value }))}
                className="input-modern min-h-[74px]"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Materi Pokok</label>
              <textarea
                value={form.materiPokok}
                onChange={e => setForm(prev => ({ ...prev, materiPokok: e.target.value }))}
                className="input-modern min-h-[74px]"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Indikator Soal</label>
              <textarea
                value={form.indikatorSoal}
                onChange={e => setForm(prev => ({ ...prev, indikatorSoal: e.target.value }))}
                className="input-modern min-h-[74px]"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Soal</label>
              <textarea
                value={form.soal}
                onChange={e => setForm(prev => ({ ...prev, soal: e.target.value }))}
                className="input-modern min-h-[92px]"
                placeholder="Tuliskan isi soal..."
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Opsi Jawaban</label>
              <textarea
                value={form.opsiJawaban}
                onChange={e => setForm(prev => ({ ...prev, opsiJawaban: e.target.value }))}
                className="input-modern min-h-[92px]"
                placeholder={'Contoh:\nA. ...\nB. ...\nC. ...\nD. ...'}
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Kunci Jawaban</label>
              <input
                type="text"
                value={form.kunciJawaban}
                onChange={e => setForm(prev => ({ ...prev, kunciJawaban: e.target.value }))}
                className="input-modern"
                placeholder="Contoh: B atau penjelasan jawaban"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Level Kognitif</label>
              <select
                value={form.levelKognitif}
                onChange={e => setForm(prev => ({ ...prev, levelKognitif: e.target.value }))}
                className="input-modern"
              >
                {['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map(level => <option key={level} value={level}>{level}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Bentuk Soal</label>
              <select
                value={form.bentukSoal}
                onChange={e => setForm(prev => ({ ...prev, bentukSoal: e.target.value }))}
                className="input-modern"
              >
                {['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai'].map(type => <option key={type} value={type}>{type}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Nomor Soal</label>
              <input
                type="text"
                value={form.nomorSoal}
                onChange={e => setForm(prev => ({ ...prev, nomorSoal: e.target.value }))}
                className="input-modern"
                placeholder="Contoh: 1-5"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Bobot</label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={form.bobot}
                onChange={e => setForm(prev => ({ ...prev, bobot: e.target.value }))}
                className="input-modern"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-500 mb-1">Catatan</label>
              <textarea
                value={form.catatan}
                onChange={e => setForm(prev => ({ ...prev, catatan: e.target.value }))}
                className="input-modern min-h-[64px]"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={saveKisiKisi}
              disabled={saving}
              className="btn-primary px-4 py-2.5 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {saving ? <i className="fas fa-circle-notch fa-spin" /> : <i className="fas fa-save" />}
              {editingId ? 'Simpan Perubahan' : 'Simpan Kisi-kisi'}
            </button>
            {editingId && (
              <button
                onClick={resetForm}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                Batal Edit
              </button>
            )}
          </div>
        </div>
      )}

      <div className="dash-card p-4 sm:p-5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Filter Mapel</label>
            <select value={filterSubject} onChange={e => setFilterSubject(e.target.value)} className="input-modern">
              <option value="">Semua Mapel</option>
              {listMapel.map(mapel => <option key={mapel} value={mapel}>{mapel}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">Filter Kelas</label>
            <select value={filterKelas} onChange={e => setFilterKelas(e.target.value)} className="input-modern">
              <option value="">Semua Kelas</option>
              {listKelas.map(kelas => <option key={kelas} value={kelas}>{kelas}</option>)}
            </select>
          </div>
          <div className="flex items-end">
            <button
              onClick={() => session && loadItems(session, filterSubject, filterKelas)}
              className="w-full px-4 py-2.5 rounded-xl border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100"
            >
              Muat Ulang
            </button>
          </div>
          <div className="flex items-end">
            <button
              onClick={downloadKisiKisiDoc}
              disabled={downloading}
              className="w-full px-4 py-2.5 rounded-xl border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50"
            >
              {downloading ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Menyiapkan...</> : <><i className="fas fa-download mr-1" /> Download Dokumen</>}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-center text-slate-400">
            <i className="fas fa-circle-notch fa-spin text-2xl" />
          </div>
        ) : items.length === 0 ? (
          <div className="p-6 text-center text-slate-400 text-sm">
            <i className="fas fa-inbox text-2xl mb-2 block" />
            Belum ada data kisi-kisi pada filter ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`table-modern ${isKepalaSekolah ? 'min-w-[1240px]' : 'min-w-[1320px]'}`}>
              <thead>
                <tr>
                  <th>No</th>
                  <th>Mapel</th>
                  <th>Kelas</th>
                  <th>Tujuan</th>
                  <th>Materi</th>
                  <th>Indikator</th>
                  <th>Soal</th>
                  <th>Opsi Jawaban</th>
                  <th>Kunci</th>
                  <th>Level</th>
                  <th>Bentuk</th>
                  <th>Nomor</th>
                  <th>Bobot</th>
                  <th>Input Oleh</th>
                  {!isKepalaSekolah && <th>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={item.kisi_id}>
                    <td>{idx + 1}</td>
                    <td>{item.subject}</td>
                    <td>{item.kelas}</td>
                    <td className="text-xs text-slate-600 max-w-[220px]">{item.tujuan_pembelajaran}</td>
                    <td className="text-xs text-slate-600 max-w-[220px]">{item.materi_pokok}</td>
                    <td className="text-xs text-slate-600 max-w-[220px]">{item.indikator_soal}</td>
                    <td className="text-xs text-slate-600 max-w-[240px] whitespace-pre-wrap">{item.soal || '-'}</td>
                    <td className="text-xs text-slate-600 max-w-[220px] whitespace-pre-wrap">{item.opsi_jawaban || '-'}</td>
                    <td className="text-xs text-slate-700 font-semibold max-w-[150px] whitespace-pre-wrap">{item.kunci_jawaban || '-'}</td>
                    <td>{item.level_kognitif}</td>
                    <td>{item.bentuk_soal}</td>
                    <td>{item.nomor_soal || '-'}</td>
                    <td>{item.bobot ?? 0}</td>
                    <td>{item.created_by_name || item.created_by || '-'}</td>
                    {!isKepalaSekolah && (
                      <td>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => startEdit(item)}
                            className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50"
                            title="Edit"
                          >
                            <i className="fas fa-edit" />
                          </button>
                          <button
                            onClick={() => deleteKisiKisi(item.kisi_id)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                            title="Hapus"
                          >
                            <i className="fas fa-trash" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
