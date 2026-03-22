'use client';
// src/app/dashboard/users/page.tsx

import { useEffect, useState, useRef } from 'react';
import { SessionUser, User } from '@/types';

const EMPTY_USER: Partial<User> & { password: string; _oldUserId?: string } = {
  user_id: '', nama: '', password: '', role: 'Siswa', kelas: '-',
  nip: '', nis: '', is_active: true, _oldUserId: '',
};

function normalizeStringList(raw: unknown): string[] {
  const toUnique = (arr: string[]) =>
    Array.from(new Set(arr.map(v => v.trim()).filter(Boolean)));

  if (Array.isArray(raw)) {
    return toUnique(raw.map(v => String(v || '')));
  }

  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return toUnique(parsed.map(v => String(v || '')));
      }
    } catch {
      // fallback ke split biasa
    }
    return toUnique(text.split(',').map(v => v.trim()));
  }

  return [];
}

function sortUsersAlphabet(data: User[]) {
  const norm = (v: string | undefined) => String(v || '').trim();
  const normKelas = (v: string | undefined) => {
    const kelas = norm(v);
    return kelas === '-' ? 'zzzz' : kelas.toLowerCase();
  };

  return [...data].sort((a, b) => {
    const roleCmp = norm(a.role).localeCompare(norm(b.role), 'id', { sensitivity: 'base' });
    if (roleCmp !== 0) return roleCmp;

    const kelasCmp = normKelas(a.kelas).localeCompare(normKelas(b.kelas), 'id', { sensitivity: 'base' });
    if (kelasCmp !== 0) return kelasCmp;

    const namaCmp = norm(a.nama).localeCompare(norm(b.nama), 'id', { sensitivity: 'base' });
    if (namaCmp !== 0) return namaCmp;

    return norm(a.user_id).localeCompare(norm(b.user_id), 'id', { sensitivity: 'base' });
  });
}

export default function UsersPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [form, setForm] = useState(EMPTY_USER);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const fileImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (s.role !== 'Admin') return;
    void loadUsers(s);

    async function loadConfig() {
      try {
        const res = await fetch('/api/config');
        const d = await res.json();
        setListKelas(normalizeStringList(d.listKelas));
        setListMapel(normalizeStringList(d.listMapel));
      } catch {
        setListKelas([]);
        setListMapel([]);
      }
    }

    void loadConfig();
  }, []);

  async function loadUsers(s: SessionUser) {
    setLoading(true);
    const res = await fetch(`/api/users?userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setUsers(Array.isArray(data) ? sortUsersAlphabet(data) : []);
    setLoading(false);
  }

  function extractGuruMapel(raw: string | undefined) {
    if (!raw) return [] as string[];
    const subjects = String(raw)
      .split(',')
      .map(x => x.trim())
      .filter(Boolean)
      .map(item => item.split(':')[0]?.trim() || '')
      .filter(Boolean);
    return Array.from(new Set(subjects));
  }

  function formatGuruMapel(subjects: string[]) {
    return subjects.map(s => s.trim()).filter(Boolean).join(',');
  }

  function openNew() {
    setEditUser(null);
    setForm({ ...EMPTY_USER });
    setShowModal(true);
  }

  function openEdit(user: User) {
    setEditUser(user);
    const normalizedKelas = user.role === 'Guru'
      ? formatGuruMapel(extractGuruMapel(user.kelas))
      : (user.kelas || '-');
    setForm({ ...user, kelas: normalizedKelas, password: '', nip: user.nip || '', nis: user.nis || '', _oldUserId: user.user_id } as typeof EMPTY_USER & { _oldUserId?: string });
    setShowModal(true);
  }

  async function save() {
    if (!session) return;
    setSaving(true);
    if (form.role === 'Guru' && extractGuruMapel(form.kelas).length === 0) {
      alert('Pilih minimal satu mata pelajaran untuk Guru.');
      setSaving(false);
      return;
    }
    // NIP/NIS otomatis jadi password jika password kosong
    const autoPassword = form.role === 'Guru' ? form.nip : form.role === 'Siswa' ? form.nis : '';
    const finalPassword = form.password || autoPassword || '';
    const normalizedKelas = form.role === 'Guru'
      ? formatGuruMapel(extractGuruMapel(form.kelas))
      : (form.kelas || '-');
    const oldUserId = (form as typeof form & { _oldUserId?: string })._oldUserId;
    const payload = {
      adminID: session.userID, token: session.token,
      userId: oldUserId || form.user_id,  // ID lama untuk WHERE clause
      newUserId: form.user_id,             // ID baru jika diubah
      nama: form.nama, password: finalPassword,
      role: form.role, kelas: normalizedKelas,
      nip: form.nip || '', nis: form.nis || '',
      isActive: form.is_active,
    };
    const method = editUser ? 'PUT' : 'POST';
    const res = await fetch('/api/users', {
      method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) { setShowModal(false); loadUsers(session); }
    else alert(data.message);
    setSaving(false);
  }

  async function toggleActive(user: User) {
    if (!session) return;
    await fetch('/api/users', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminID: session.userID, token: session.token,
        userId: user.user_id, nama: user.nama, role: user.role,
        kelas: user.kelas, isActive: !user.is_active,
      }),
    });
    loadUsers(session);
  }

  async function deleteUser(userId: string) {
    if (!session || !confirm('Hapus user ini?')) return;
    await fetch('/api/users', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminID: session.userID, token: session.token, userId }),
    });
    loadUsers(session);
  }

  function downloadTemplate(filename: string, rows: string[]) {
    const csv = rows.join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadTemplateGuru() {
    downloadTemplate('template_import_user_guru.csv', [
      'user_id,nama,password,role,kelas,nip,nis',
      '# Template khusus Guru',
      '# Kolom kelas diisi MAPEL (tanpa kelas), contoh: Matematika',
      '# NIP otomatis jadi password jika kolom password dikosongkan',
      'GUR001,Siti Lestari S.Pd,,Guru,Matematika,197702142010011013,',
      "GUR002,Ahmad Rifa'i S.Pd,,Guru,Bahasa Indonesia,198305092011011004,",
    ]);
  }

  function downloadTemplateSiswa() {
    downloadTemplate('template_import_user_siswa.csv', [
      'user_id,nama,password,role,kelas,nip,nis',
      '# Template khusus Siswa',
      '# NIS otomatis jadi password jika kolom password dikosongkan',
      'SIS001,Budi Santoso,,Siswa,X-A,,1234567890',
      'SIS002,Ani Rahayu,,Siswa,X-B,,1234567891',
    ]);
  }

  async function handleImportCSV(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setImporting(true);
    const file = e.target.files[0];
    const text = await file.text();
    const lines = text.split('\n').map(l => l.trim()).filter(l => l);
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/^"|"$/g, ''));

    const usersToImport = lines.slice(1).map(line => {
      const vals = line.split(',').map(v => v.trim().replace(/^"|"$/g, ''));
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { obj[h] = vals[i] || ''; });
      return obj;
    }).filter(u => u.user_id);

    if (usersToImport.length === 0) {
      alert('Tidak ada data valid di file CSV.');
      setImporting(false);
      return;
    }

    const res = await fetch('/api/users/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminID: session.userID, token: session.token, users: usersToImport }),
    });
    const data = await res.json();

    if (data.success) {
      alert(`✅ Berhasil import ${data.imported} user.\n${data.skipped > 0 ? `⚠️ ${data.skipped} dilewati (ID duplikat atau data tidak lengkap).` : ''}`);
      loadUsers(session);
    } else {
      alert('Import gagal: ' + data.message);
    }

    setImporting(false);
    if (fileImportRef.current) fileImportRef.current.value = '';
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

  const filtered = sortUsersAlphabet(users.filter(u =>
    u.nama?.toLowerCase().includes(search.toLowerCase()) ||
    u.user_id?.toLowerCase().includes(search.toLowerCase()) ||
    u.role?.toLowerCase().includes(search.toLowerCase())
  ));

  const roleBadge = (role: string) => ({
    Admin: 'bg-purple-100 text-purple-700',
    Guru: 'bg-blue-100 text-blue-700',
    Siswa: 'bg-green-100 text-green-700',
  }[role] || 'bg-slate-100 text-slate-600');

  const guruMapelSelected = extractGuruMapel(form.kelas);
  const guruMapelOptions = Array.from(new Set([...listMapel, ...guruMapelSelected]));
  const kelasFromUsers = Array.from(new Set(
    users
      .filter(u => u.role === 'Siswa')
      .flatMap(u => String(u.kelas || '').split(',').map(v => v.trim()))
      .filter(v => v && v !== '-')
  ));
  const kelasOptions = Array.from(new Set([
    ...listKelas,
    ...kelasFromUsers,
    ...(form.role === 'Siswa' && form.kelas && String(form.kelas).trim() !== '-' ? [String(form.kelas).trim()] : []),
  ])).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));

  return (
    <div className="space-y-4 sm:space-y-5 fade-in">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-800 font-heading">Manajemen User</h1>
          <p className="text-slate-500 text-sm">Kelola akun Admin, Guru, dan Siswa</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:flex items-stretch sm:items-center gap-2 w-full xl:w-auto">
          <button onClick={downloadTemplateGuru}
            className="px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 flex items-center justify-center gap-2 text-sm transition-all w-full xl:w-auto">
            <i className="fas fa-download text-blue-500" /> Template Guru
          </button>
          <button onClick={downloadTemplateSiswa}
            className="px-4 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 flex items-center justify-center gap-2 text-sm transition-all w-full xl:w-auto">
            <i className="fas fa-download text-green-500" /> Template Siswa
          </button>
          <label className={`px-4 py-2.5 rounded-xl border-2 border-blue-200 text-blue-700 font-semibold hover:bg-blue-50 flex items-center justify-center gap-2 text-sm transition-all cursor-pointer w-full xl:w-auto ${importing ? 'opacity-50' : ''}`}>
            {importing
              ? <><i className="fas fa-circle-notch fa-spin" /> Mengimpor...</>
              : <><i className="fas fa-file-import" /> Import CSV</>
            }
            <input ref={fileImportRef} type="file" accept=".csv" className="hidden"
              onChange={handleImportCSV} disabled={importing} />
          </label>
          <button onClick={openNew} className="btn-primary flex items-center justify-center gap-2 px-5 w-full sm:col-span-2 xl:w-auto xl:col-span-1">
            <i className="fas fa-user-plus" /> Tambah User
          </button>
        </div>
      </div>

      {/* Info template */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 flex gap-2 text-xs sm:text-sm text-blue-700">
        <i className="fas fa-info-circle text-blue-500 flex-shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <span>Format CSV:</span>{' '}
          <code className="bg-blue-100 px-1.5 py-0.5 rounded break-all">user_id, nama, password, role, kelas, nip, nis</code>{' '}
          <span>Gunakan template terpisah (Guru/Siswa). Untuk Guru, kolom kelas diisi mapel (tanpa kelas).</span>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {['Admin', 'Guru', 'Siswa'].map(role => (
          <div key={role} className="dash-card p-3 sm:p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-500 uppercase tracking-wide">Jumlah</p>
              <div className="text-2xl font-bold font-heading text-slate-800">
                {users.filter(u => u.role === role).length}
              </div>
            </div>
            <div className={`text-xs font-semibold badge ${roleBadge(role)}`}>{role}</div>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="dash-card">
        <div className="p-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2 flex-wrap">
            <i className="fas fa-users text-blue-500" /> Daftar User
            <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
          </h2>
          <input type="text" placeholder="Cari user..."
            value={search} onChange={e => setSearch(e.target.value)}
            className="input-modern w-full md:w-64 text-sm"
            style={{ userSelect: 'text' } as React.CSSProperties}
          />
        </div>

        {loading ? (
          <div className="p-8 text-center text-slate-400"><i className="fas fa-circle-notch fa-spin text-2xl" /></div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-slate-400 text-sm">
            <i className="fas fa-search text-xl mb-2 block" />
            User tidak ditemukan.
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {filtered.map(user => (
                <div key={user.user_id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 text-sm break-words">{user.nama}</p>
                      <code className="inline-block mt-1 text-[11px] bg-slate-100 px-2 py-1 rounded break-all">{user.user_id}</code>
                    </div>
                    <span className={`badge ${roleBadge(user.role)}`}>{user.role}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 p-2.5">
                      <p className="text-slate-400 mb-1">NIP / NIS</p>
                      <p className="font-mono text-slate-600 break-all">
                        {user.role === 'Guru' && user.nip
                          ? user.nip
                          : user.role === 'Siswa' && user.nis
                            ? user.nis
                            : '-'}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2.5">
                      <p className="text-slate-400 mb-1">Kelas / Mapel</p>
                      <p className="text-slate-600 break-words">{user.kelas || '-'}</p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <button onClick={() => toggleActive(user)}
                      className={`px-3 py-1 rounded-full text-xs font-bold transition-all ${user.is_active ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-600 hover:bg-red-200'}`}>
                      {user.is_active ? 'Aktif' : 'Non-Aktif'}
                    </button>
                    <div className="flex items-center gap-2 flex-wrap sm:justify-end">
                      <button onClick={() => openEdit(user)} className="px-2.5 py-1.5 rounded-lg border border-amber-200 text-amber-600 hover:bg-amber-50 text-xs font-semibold transition-all">
                        <i className="fas fa-edit mr-1" /> Edit
                      </button>
                      <button onClick={() => deleteUser(user.user_id)} className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold transition-all">
                        <i className="fas fa-trash mr-1" /> Hapus
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="table-modern min-w-[860px]">
                <thead>
                  <tr><th>User ID</th><th>Nama</th><th>Role</th><th>NIP / NIS</th><th>Kelas/Mapel</th><th>Status</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  {filtered.map(user => (
                    <tr key={user.user_id}>
                      <td><code className="text-xs bg-slate-100 px-2 py-1 rounded">{user.user_id}</code></td>
                      <td className="font-semibold text-slate-800 text-sm">{user.nama}</td>
                      <td><span className={`badge ${roleBadge(user.role)}`}>{user.role}</span></td>
                      <td className="text-sm text-slate-500">
                        {user.role === 'Guru' && user.nip
                          ? <span className="font-mono text-xs">{user.nip}</span>
                          : user.role === 'Siswa' && user.nis
                            ? <span className="font-mono text-xs">{user.nis}</span>
                            : <span className="text-slate-300">-</span>}
                      </td>
                      <td className="text-sm text-slate-500 max-w-[220px] truncate">{user.kelas || '-'}</td>
                      <td>
                        <button onClick={() => toggleActive(user)}
                          className={`px-3 py-1 rounded-full text-xs font-bold transition-all ${user.is_active ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-600 hover:bg-red-200'}`}>
                          {user.is_active ? 'Aktif' : 'Non-Aktif'}
                        </button>
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <button onClick={() => openEdit(user)} className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 transition-all">
                            <i className="fas fa-edit" />
                          </button>
                          <button onClick={() => deleteUser(user.user_id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-500 transition-all">
                            <i className="fas fa-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Modal Tambah/Edit User */}
      {showModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowModal(false)} />
          <div className="relative min-h-full flex items-start justify-center px-0 sm:px-4 pt-3 sm:pt-6 pb-4">
            <div className="relative bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-2xl p-4 sm:p-6 max-h-[calc(100dvh-0.75rem)] sm:max-h-[calc(100dvh-3rem)] overflow-y-auto">
            <h3 className="text-lg sm:text-xl font-bold text-slate-800 font-heading mb-4 sm:mb-5">
              {editUser ? 'Edit User' : 'Tambah User Baru'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">User ID</label>
                <input type="text" value={form.user_id || ''}
                  onChange={e => setForm(f => ({ ...f, user_id: e.target.value }))}
                  className="input-modern" placeholder="Contoh: SIS002"
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Nama Lengkap</label>
                <input type="text" value={form.nama || ''}
                  onChange={e => setForm(f => ({ ...f, nama: e.target.value }))}
                  className="input-modern" placeholder="Nama lengkap"
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              {form.role === 'Guru' && (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    NIP <span className="text-blue-500 font-normal">(otomatis jadi password)</span>
                  </label>
                  <input type="text" value={form.nip || ''}
                    onChange={e => setForm(f => ({ ...f, nip: e.target.value, password: e.target.value }))}
                    className="input-modern" placeholder="Contoh: 197702142010011013"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              {form.role === 'Siswa' && (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-slate-600 mb-1">
                    NIS <span className="text-blue-500 font-normal">(otomatis jadi password)</span>
                  </label>
                  <input type="text" value={form.nis || ''}
                    onChange={e => setForm(f => ({ ...f, nis: e.target.value, password: e.target.value }))}
                    className="input-modern" placeholder="Contoh: 1234567890"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  Password
                  {form.role === 'Guru' && <span className="text-slate-400 font-normal ml-1">(terisi otomatis dari NIP)</span>}
                  {form.role === 'Siswa' && <span className="text-slate-400 font-normal ml-1">(terisi otomatis dari NIS)</span>}
                  {editUser && <span className="text-slate-400 font-normal ml-1">(kosongkan jika tidak diubah)</span>}
                </label>
                <input type="text" value={form.password || ''}
                  onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                  className="input-modern"
                  placeholder={form.role === 'Guru' ? 'Otomatis dari NIP' : form.role === 'Siswa' ? 'Otomatis dari NIS' : 'Password'}
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Role</label>
                <select value={form.role}
                  onChange={e => {
                    const nextRole = e.target.value as User['role'];
                    setForm(f => {
                      if (nextRole === 'Guru') {
                        return { ...f, role: nextRole, kelas: formatGuruMapel(extractGuruMapel(f.kelas)) };
                      }
                      if (nextRole === 'Siswa') {
                        const nextKelas = String(f.kelas || '').trim();
                        return { ...f, role: nextRole, kelas: kelasOptions.includes(nextKelas) ? nextKelas : '-' };
                      }
                      return { ...f, role: nextRole, kelas: '-' };
                    });
                  }}
                  className="input-modern">
                  <option value="Siswa">Siswa</option>
                  <option value="Guru">Guru</option>
                  <option value="Admin">Admin</option>
                </select>
              </div>
              <div className={form.role === 'Guru' ? 'sm:col-span-2' : ''}>
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  {form.role === 'Siswa' ? 'Kelas' : form.role === 'Guru' ? 'Tugas Mengajar (Pilih Mapel)' : 'Keterangan'}
                </label>
                {form.role === 'Siswa' ? (
                  kelasOptions.length > 0 ? (
                    <select value={form.kelas || '-'}
                      onChange={e => setForm(f => ({ ...f, kelas: e.target.value }))}
                      className="input-modern">
                      <option value="-">-</option>
                      {kelasOptions.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  ) : (
                    <input type="text" value={form.kelas === '-' ? '' : (form.kelas || '')}
                      onChange={e => setForm(f => ({ ...f, kelas: e.target.value || '-' }))}
                      className="input-modern" placeholder="Contoh: X-A"
                      style={{ userSelect: 'text' } as React.CSSProperties} />
                  )
                ) : form.role === 'Guru' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 min-h-[48px]">
                      {guruMapelOptions.length === 0 ? (
                        <span className="text-xs text-slate-400">Belum ada mapel di Pengaturan.</span>
                      ) : (
                        guruMapelOptions.map(mapel => {
                          const selected = guruMapelSelected.includes(mapel);
                          return (
                            <button
                              key={mapel}
                              type="button"
                              onClick={() => {
                                setForm(f => {
                                  const current = extractGuruMapel(f.kelas);
                                  const next = current.includes(mapel)
                                    ? current.filter(m => m !== mapel)
                                    : [...current, mapel];
                                  return { ...f, kelas: formatGuruMapel(next) };
                                });
                              }}
                              className={`px-3 py-1.5 rounded-lg border-2 text-xs font-semibold transition-all ${
                                selected
                                  ? 'bg-blue-500 border-blue-500 text-white'
                                  : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300 hover:bg-blue-50'
                              }`}
                            >
                              {selected && <i className="fas fa-check mr-1 text-[10px]" />}
                              {mapel}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      Guru mapel berlaku untuk seluruh kelas.
                    </p>
                  </div>
                ) : (
                  <input type="text" value={form.kelas || ''}
                    onChange={e => setForm(f => ({ ...f, kelas: e.target.value }))}
                    className="input-modern" placeholder="-"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                )}
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.is_active !== false}
                  onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} />
                <span className="text-sm text-slate-600 font-medium">Akun aktif</span>
              </label>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 mt-5 sm:mt-6">
              <button onClick={() => setShowModal(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50">
                Batal
              </button>
              <button onClick={save} disabled={saving}
                className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50">
                {saving ? <i className="fas fa-circle-notch fa-spin" /> : 'Simpan'}
              </button>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

