'use client';
// src/app/dashboard/users/page.tsx

import { useEffect, useState, useRef, useMemo } from 'react';
import { SessionUser, User } from '@/types';
import {
  buildClassOptionsWithJenjang,
  formatClassTokenDisplay,
  normalizeClassToken,
} from '@/lib/class-utils';
import {
  createAuthHeaders,
  isAdminOrSuperRole,
  isProtectedAccount,
  isSuperAdminAccount,
} from '@/lib/role-access';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';

const EMPTY_USER: Partial<User> & { password: string; _oldUserId?: string } = {
  user_id: '', nama: '', password: '', role: 'Siswa', kelas: '-',
  nip: '', nis: '', is_active: true, _oldUserId: '',
};

const ROLE_PRIORITY: Record<string, number> = {
  'Super Admin': 0,
  Admin: 1,
  'Kepala Sekolah': 2,
  Guru: 3,
  Siswa: 4,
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

  return [...data].sort((a, b) => {
    const roleA = norm(a.role);
    const roleB = norm(b.role);
    const priorityA = ROLE_PRIORITY[roleA] ?? 99;
    const priorityB = ROLE_PRIORITY[roleB] ?? 99;
    if (priorityA !== priorityB) return priorityA - priorityB;

    const namaCmp = norm(a.nama).localeCompare(norm(b.nama), 'id', { sensitivity: 'base' });
    if (namaCmp !== 0) return namaCmp;

    const userIdCmp = norm(a.user_id).localeCompare(norm(b.user_id), 'id', { sensitivity: 'base' });
    if (userIdCmp !== 0) return userIdCmp;

    const kelasA = norm(a.kelas) === '-' ? 'zzzz' : norm(a.kelas).toLowerCase();
    const kelasB = norm(b.kelas) === '-' ? 'zzzz' : norm(b.kelas).toLowerCase();
    return kelasA.localeCompare(kelasB, 'id', { sensitivity: 'base' });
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
  const [filterRole, setFilterRole] = useState<'Semua' | User['role']>('Semua');
  const [filterKelas, setFilterKelas] = useState('Semua');
  const [filterStatus, setFilterStatus] = useState<'Semua' | 'Aktif' | 'Non-Aktif'>('Semua');
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileImportRef = useRef<HTMLInputElement>(null);
  const [guruAssignMapel, setGuruAssignMapel] = useState('');
  const [guruAssignKelas, setGuruAssignKelas] = useState('');

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (!isAdminOrSuperRole(s.role)) return;
    void loadUsers(s);

    async function loadConfig() {
      try {
        const d = (await fetchAppConfigClient()) || {};
        // config loaded via fetchAppConfigClient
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
    const res = await fetch('/api/users', { headers: createAuthHeaders(s) });
    const data = await res.json();
    setUsers(Array.isArray(data) ? sortUsersAlphabet(data) : []);
    setSelectedUserIds(new Set());
    setLoading(false);
  }

  function normalizeGuruAssignment(raw: string | undefined) {
    const entries = String(raw || '')
      .split(',')
      .map(v => v.trim())
      .filter(Boolean)
      .map((token) => {
        const [subjectPart, ...kelasParts] = token.split(':');
        const subject = String(subjectPart || '').trim();
        const kelas = kelasParts.join(':').trim();
        if (!subject || !kelas) return '';
        return `${subject}:${kelas}`;
      })
      .filter(Boolean);
    return Array.from(new Map(entries.map(item => [item.toLowerCase(), item])).values()).join(',');
  }

  function parseGuruAssignmentPairs(raw: string | undefined) {
    return normalizeGuruAssignment(raw)
      .split(',')
      .map(x => x.trim())
      .filter(Boolean)
      .map((item) => {
        const [subjectPart, ...kelasParts] = item.split(':');
        const subject = String(subjectPart || '').trim();
        const kelas = kelasParts.join(':').trim();
        return { subject, kelas };
      })
      .filter(pair => pair.subject && pair.kelas);
  }

  function formatGuruAssignmentPairs(pairs: Array<{ subject: string; kelas: string }>) {
    return normalizeGuruAssignment(pairs.map(pair => `${pair.subject}:${pair.kelas}`).join(','));
  }

  function addGuruAssignmentPair() {
    const subject = String(guruAssignMapel || '').trim();
    const kelas = String(guruAssignKelas || '').trim();
    if (!subject || !kelas) {
      alert('Pilih mapel dan kelas terlebih dahulu.');
      return;
    }

    setForm(prev => {
      const current = parseGuruAssignmentPairs(prev.kelas);
      const exists = current.some(
        pair => pair.subject.toLowerCase() === subject.toLowerCase() && pair.kelas.toLowerCase() === kelas.toLowerCase()
      );
      if (exists) return prev;
      const next = [...current, { subject, kelas }];
      return { ...prev, kelas: formatGuruAssignmentPairs(next) || '-' };
    });
  }

  function removeGuruAssignmentPair(subject: string, kelas: string) {
    setForm(prev => {
      const current = parseGuruAssignmentPairs(prev.kelas);
      const next = current.filter(
        pair => !(pair.subject.toLowerCase() === subject.toLowerCase() && pair.kelas.toLowerCase() === kelas.toLowerCase())
      );
      return { ...prev, kelas: formatGuruAssignmentPairs(next) || '-' };
    });
  }

  function splitUserKelas(kelas: string | undefined) {
    return String(kelas || '')
      .split(',')
      .map(v => v.trim())
      .map((token) => {
        const [subjectPart, ...kelasParts] = token.split(':');
        const kelasValue = kelasParts.join(':').trim();
        return formatClassTokenDisplay(kelasValue || subjectPart.trim());
      })
      .filter(v => v && v !== '-');
  }

  const isSuperAdmin = isSuperAdminAccount(session?.role, session?.userID);

  function isProtectedUser(u: { user_id: string; role: string }) {
    return isProtectedAccount(u.role, u.user_id);
  }

  function openNew() {
    setEditUser(null);
    setForm({ ...EMPTY_USER });
    setGuruAssignMapel(listMapel[0] || '');
    setGuruAssignKelas(listKelas[0] || '');
    setShowModal(true);
  }

  function openEdit(user: User) {
    if (!isSuperAdmin && isProtectedUser(user)) {
      alert('Hanya Admin Utama (smansasihsmart) yang berhak mengedit akun Admin Utama atau Kepala Sekolah.');
      return;
    }
    setEditUser(user);
    const normalizedKelas = user.role === 'Guru'
      ? (normalizeGuruAssignment(user.kelas) || '-')
      : (user.kelas || '-');
    setForm({ ...user, kelas: normalizedKelas, password: '', nip: user.nip || '', nis: user.nis || '', _oldUserId: user.user_id } as typeof EMPTY_USER & { _oldUserId?: string });
    const pairs = parseGuruAssignmentPairs(normalizedKelas);
    setGuruAssignMapel(pairs[0]?.subject || listMapel[0] || '');
    setGuruAssignKelas(pairs[0]?.kelas || listKelas[0] || '');
    setShowModal(true);
  }

  async function save() {
    if (!session) return;
    setSaving(true);
    if (form.role === 'Guru' && parseGuruAssignmentPairs(form.kelas).length === 0) {
      alert('Tambahkan minimal satu assignment Guru (Mapel + Kelas).');
      setSaving(false);
      return;
    }
    // Hanya akun baru non-Admin/Super Admin yang otomatis diisi 'smansasih' jika password dikosongkan.
    // Saat mengedit akun, password kosong berarti mempertahankan password lama di database.
    const autoPassword = !editUser && form.role !== 'Admin' && form.role !== 'Super Admin' ? 'smansasih' : '';
    const finalPassword = form.password || autoPassword || '';
    const normalizedKelas = form.role === 'Guru'
      ? (formatGuruAssignmentPairs(parseGuruAssignmentPairs(form.kelas)) || '-')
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
    if (!isSuperAdmin && isProtectedUser(user)) {
      alert('Hanya Admin Utama (smansasihsmart) yang berhak mengubah status akun ini.');
      return;
    }
    const res = await fetch('/api/users', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminID: session.userID, token: session.token,
        userId: user.user_id, nama: user.nama, role: user.role,
        kelas: user.kelas, isActive: !user.is_active,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      alert(data.message || 'Gagal mengubah status user.');
      return;
    }
    loadUsers(session);
  }

  async function deleteUser(userId: string) {
    if (session?.userID === userId) {
      alert('Tidak bisa menghapus akun sendiri.');
      return;
    }
    if (!isSuperAdmin) {
      const u = users.find(x => x.user_id === userId);
      if (u && isProtectedUser(u)) {
        alert('Hanya Admin Utama (smansasihsmart) yang berhak menghapus akun Admin Utama atau Kepala Sekolah.');
        return;
      }
    }
    if (!session || !confirm('Hapus user ini?')) return;
    const res = await fetch('/api/users', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminID: session.userID, token: session.token, userId }),
    });
    const data = await res.json();
    if (!data.success) {
      alert(data.message || 'Gagal menghapus user.');
      return;
    }
    setSelectedUserIds(prev => {
      if (!prev.has(userId)) return prev;
      const next = new Set(prev);
      next.delete(userId);
      return next;
    });
    loadUsers(session);
  }

  function toggleSelectUser(userId: string) {
    setSelectedUserIds(prev => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  async function deleteSelectedUsers() {
    if (!session || selectedUserIds.size === 0) return;

    const userIds = Array.from(selectedUserIds).filter(id => {
      if (id === session.userID) return false;
      if (!isSuperAdmin) {
        const u = users.find(x => x.user_id === id);
        if (u && isProtectedUser(u)) return false;
      }
      return true;
    });
    if (userIds.length === 0) {
      alert('Tidak ada user yang bisa dihapus.');
      return;
    }

    if (!confirm(`Hapus ${userIds.length} user terpilih?`)) return;

    setBulkDeleting(true);
    try {
      const res = await fetch('/api/users', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminID: session.userID,
          token: session.token,
          userIds,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal menghapus user terpilih.');
        return;
      }
      alert(`Berhasil menghapus ${data.deletedCount ?? userIds.length} user.`);
      await loadUsers(session);
    } finally {
      setBulkDeleting(false);
    }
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
      'user_id,nama,password,role,mapel,nip',
      '# Template khusus Guru',
      '# Kolom mapel diisi assignment guru wajib format Mapel:Kelas (pisahkan koma jika lebih dari satu).',
      '# Password otomatis menjadi smansasih jika kolom password dikosongkan',
      'GUR001,Siti Lestari S.Pd,,Guru,Matematika:X-A,197702142010011013',
      "GUR002,Ahmad Rifa'i S.Pd,,Guru,Bahasa Indonesia:X-B,198305092011011004",
    ]);
  }

  function downloadTemplateSiswa() {
    downloadTemplate('template_import_user_siswa.csv', [
      'user_id,nama,password,role,kelas,nis',
      '# Template khusus Siswa',
      '# Password otomatis menjadi smansasih jika kolom password dikosongkan',
      'SIS001,Budi Santoso,,Siswa,X-A,1234567890',
      'SIS002,Ani Rahayu,,Siswa,X-B,1234567891',
    ]);
  }

  async function handleDownloadUsersExcel() {
    if (!session || filtered.length === 0) return;
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (filterRole !== 'Semua') params.set('role', filterRole);
      if (filterKelas !== 'Semua') params.set('kelas', filterKelas);
      if (filterStatus !== 'Semua') params.set('status', filterStatus);

      const query = params.toString();
      const res = await fetch(`/api/users/export-excel${query ? `?${query}` : ''}`, {
        headers: createAuthHeaders(session),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        alert(errJson?.error || 'Gagal mengunduh data pengguna.');
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const filenameMatch = disposition.match(/filename="([^"]+)"/i);
      const filename = filenameMatch?.[1] || 'data_pengguna.xlsx';

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('Terjadi kesalahan saat mengunduh data pengguna.');
    } finally {
      setExporting(false);
    }
  }

  function parseCsvLine(line: string, delimiter: ',' | ';') {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        const next = line[i + 1];
        if (inQuotes && next === '"') {
          current += '"';
          i++;
          continue;
        }
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === delimiter && !inQuotes) {
        values.push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
    values.push(current.trim());
    return values;
  }

  function normalizeCsvHeader(header: string) {
    return String(header || '')
      .replace(/^\uFEFF/, '')
      .replace(/^"|"$/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_');
  }

  function normalizeImportRole(raw: string) {
    const value = String(raw || '').trim().toLowerCase();
    if (!value) return '';
    if (['super admin', 'superadmin', 'super_admin'].includes(value)) return 'Super Admin';
    if (value === 'admin') return 'Admin';
    if (['kepala sekolah', 'kepsek', 'headmaster', 'principal'].includes(value)) return 'Kepala Sekolah';
    if (['guru', 'teacher', 'pengajar'].includes(value)) return 'Guru';
    if (['siswa', 'student', 'murid'].includes(value)) return 'Siswa';
    return raw.trim();
  }

  async function handleImportCSV(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setImporting(true);
    try {
      const file = e.target.files[0];
      const text = await file.text();
      const rawLines = text
        .split(/\r?\n/g)
        .map(line => line.trim())
        .filter(Boolean);
      const dataLines = rawLines.filter(line => !line.startsWith('#') && !line.startsWith('//'));

      if (dataLines.length < 2) {
        alert('CSV tidak berisi data user yang bisa diimpor.');
        return;
      }

      const headerLine = dataLines[0];
      const delimiter: ',' | ';' =
        headerLine.split(';').length > headerLine.split(',').length ? ';' : ',';

      const headers = parseCsvLine(headerLine, delimiter).map(normalizeCsvHeader);
      const usersToImport = dataLines
        .slice(1)
        .map((line) => {
          const vals = parseCsvLine(line, delimiter).map(v => v.replace(/^"|"$/g, '').trim());
          const obj: Record<string, string> = {};
          headers.forEach((h, i) => { obj[h] = vals[i] || ''; });

          const user_id = String(obj.user_id || obj.userid || obj.id_user || obj.id || '').trim();
          const nama = String(obj.nama || obj.name || '').trim();
          const role = normalizeImportRole(String(obj.role || obj.jabatan || ''));
          const kelas = String(obj.kelas || obj.mapel || '-').trim();
          const nip = String(obj.nip || '').trim();
          const nis = String(obj.nis || '').trim();
          const password = String(obj.password || obj.pass || '').trim();

          return { user_id, nama, role, kelas, nip, nis, password };
        })
        .filter((row) => row.user_id);

      if (usersToImport.length === 0) {
        alert('Tidak ada data valid di file CSV.');
        return;
      }

      const res = await fetch('/api/users/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminID: session.userID, token: session.token, users: usersToImport }),
      });
      const data = await res.json();

      if (data.success) {
        let message = `Berhasil import ${data.imported} user.`;
        if (data.skipped > 0) {
          message += `\n${data.skipped} dilewati (duplikat / data tidak valid).`;
        }
        const errorList = Array.isArray(data.errors) ? data.errors.filter(Boolean) : [];
        if (errorList.length > 0) {
          const max = 8;
          const preview = errorList.slice(0, max).map((item: string) => `- ${item}`).join('\n');
          message += `\n\nDetail error:\n${preview}`;
          if (errorList.length > max) {
            message += `\n... dan ${errorList.length - max} error lainnya.`;
          }
        }
        alert(message);
        loadUsers(session);
      } else {
        alert('Import gagal: ' + data.message);
      }
    } finally {
      setImporting(false);
      if (fileImportRef.current) fileImportRef.current.value = '';
    }
  }

  const kelasFilterOptions = useMemo(
    () => buildClassOptionsWithJenjang(users.flatMap(u => splitUserKelas(u.kelas))),
    [users]
  );

  const filtered = useMemo(() => {
    const searchLower = search.toLowerCase();
    return sortUsersAlphabet(users.filter(u => {
      const matchSearch = !searchLower
        || u.nama?.toLowerCase().includes(searchLower)
        || u.user_id?.toLowerCase().includes(searchLower)
        || u.role?.toLowerCase().includes(searchLower);
      const matchRole = filterRole === 'Semua' || u.role === filterRole;
      const matchKelas =
        filterKelas === 'Semua' ||
        splitUserKelas(u.kelas).some((k) => normalizeClassToken(k) === normalizeClassToken(filterKelas));
      const matchStatus = filterStatus === 'Semua' || (filterStatus === 'Aktif' ? u.is_active : !u.is_active);
      return matchSearch && matchRole && matchKelas && matchStatus;
    }));
  }, [users, search, filterRole, filterKelas, filterStatus]);

  const selectableFilteredUsers = useMemo(() => {
    return filtered.filter(u => {
      if (u.user_id === session?.userID) return false;
      if (!isSuperAdmin && isProtectedUser(u)) return false;
      return true;
    });
  }, [filtered, session?.userID, isSuperAdmin]);

  const selectableFilteredIds = useMemo(
    () => selectableFilteredUsers.map(u => u.user_id),
    [selectableFilteredUsers]
  );
  const selectedVisibleCount = selectableFilteredIds.filter(id => selectedUserIds.has(id)).length;
  const allVisibleSelected = selectableFilteredIds.length > 0 && selectedVisibleCount === selectableFilteredIds.length;
  const hasActiveFilter = search !== '' || filterRole !== 'Semua' || filterKelas !== 'Semua' || filterStatus !== 'Semua';

  const roleBadge = (role: string) => ({
    'Super Admin': 'bg-slate-900 text-white',
    Admin: 'bg-purple-100 text-purple-700',
    'Kepala Sekolah': 'bg-indigo-100 text-indigo-700',
    Guru: 'bg-blue-100 text-blue-700',
    Siswa: 'bg-green-100 text-green-700',
  }[role] || 'bg-slate-100 text-slate-600');

  const guruAssignmentPairs = useMemo(
    () => parseGuruAssignmentPairs(form.kelas),
    [form.kelas]
  );
  const guruMapelOptions = useMemo(() => {
    return Array.from(new Set([
      ...listMapel,
      ...guruAssignmentPairs.map(pair => pair.subject),
    ])).sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
  }, [listMapel, guruAssignmentPairs]);

  const guruKelasOptions = useMemo(() => {
    return buildClassOptionsWithJenjang([
      ...listKelas,
      ...users
        .filter(u => u.role === 'Siswa')
        .flatMap(u => splitUserKelas(u.kelas)),
      ...guruAssignmentPairs.map(pair => pair.kelas),
    ]);
  }, [listKelas, users, guruAssignmentPairs]);

  const kelasFromUsers = useMemo(() => {
    return Array.from(new Set(
      users
        .filter(u => u.role === 'Siswa')
        .flatMap(u => splitUserKelas(u.kelas))
    ));
  }, [users]);

  const kelasOptions = useMemo(() => {
    return buildClassOptionsWithJenjang([
      ...listKelas,
      ...kelasFromUsers,
      ...(form.role === 'Siswa' && form.kelas && String(form.kelas).trim() !== '-' ? [String(form.kelas).trim()] : []),
    ]);
  }, [listKelas, kelasFromUsers, form.role, form.kelas]);

  if (!session) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-circle-notch fa-spin text-2xl mb-2" />
          <p className="text-xs">Memuat sesi user...</p>
        </div>
      </div>
    );
  }

  if (!isAdminOrSuperRole(session.role)) {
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
    <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
      {/* Header */}
      <div className="flex-shrink-0 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-users text-blue-500 text-base sm:text-lg" /> Data Pengguna
          </h1>
          <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
          <span className="hidden xl:inline text-xs text-slate-400">| Kelola akun Admin, Kepala Sekolah, Guru, dan Siswa</span>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full lg:w-auto">
          <button onClick={downloadTemplateGuru}
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 font-semibold hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 text-xs transition-all">
            <i className="fas fa-download text-blue-500 text-[11px]" /> Template Guru
          </button>
          <button onClick={downloadTemplateSiswa}
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 font-semibold hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 text-xs transition-all">
            <i className="fas fa-download text-green-500 text-[11px]" /> Template Siswa
          </button>
          <label className={`h-8 px-2.5 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-700 font-semibold hover:bg-blue-100 inline-flex items-center justify-center gap-1.5 text-xs transition-all cursor-pointer ${importing ? 'opacity-50' : ''}`}>
            {importing
              ? <><i className="fas fa-circle-notch fa-spin text-[11px]" /> Mengimpor...</>
              : <><i className="fas fa-file-import text-[11px]" /> Import CSV</>
            }
            <input ref={fileImportRef} type="file" accept=".csv" className="hidden"
              onChange={handleImportCSV} disabled={importing} />
          </label>
          <button
            onClick={handleDownloadUsersExcel}
            disabled={loading || exporting || filtered.length === 0}
            className="h-8 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50/80 text-emerald-700 font-semibold hover:bg-emerald-100 inline-flex items-center justify-center gap-1.5 text-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            title={hasActiveFilter ? 'Download data pengguna sesuai filter aktif (.xlsx)' : 'Download semua data pengguna (.xlsx)'}
          >
            {exporting
              ? <><i className="fas fa-circle-notch fa-spin text-[11px]" /> Mengunduh...</>
              : <><i className="fas fa-file-excel text-[11px]" /> Download Data</>
            }
          </button>
          <button onClick={openNew} className="btn-primary h-8 inline-flex items-center justify-center gap-1.5 px-3 text-xs">
            <i className="fas fa-user-plus text-[11px]" /> Tambah User
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="dash-card dash-card-table flex-1 flex flex-col min-h-0">
        <div className="flex-shrink-0 p-2 sm:p-2.5 border-b border-slate-100 space-y-2 bg-white/95 backdrop-blur-sm z-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-1.5 items-center">
            <div className="relative sm:col-span-2 lg:col-span-4">
              <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
              <input type="text" placeholder="Cari nama / ID / role..."
                value={search} onChange={e => setSearch(e.target.value)}
                className="h-8 w-full text-xs rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <select
              value={filterRole}
              onChange={e => setFilterRole(e.target.value as 'Semua' | User['role'])}
              className="h-8 lg:col-span-2 text-xs rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500"
            >
              <option value="Semua">Semua Role</option>
              <option value="Super Admin">Super Admin</option>
              <option value="Admin">Admin</option>
              <option value="Kepala Sekolah">Kepala Sekolah</option>
              <option value="Guru">Guru</option>
              <option value="Siswa">Siswa</option>
            </select>
            <select
              value={filterKelas}
              onChange={e => setFilterKelas(e.target.value)}
              className="h-8 lg:col-span-3 text-xs rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500"
            >
              <option value="Semua">Semua Kelas/Mapel</option>
              {kelasFilterOptions.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value as 'Semua' | 'Aktif' | 'Non-Aktif')}
              className="h-8 lg:col-span-2 text-xs rounded-lg border border-slate-300 bg-white px-2 text-slate-700 focus:outline-none focus:border-indigo-500"
            >
              <option value="Semua">Semua Status</option>
              <option value="Aktif">Aktif</option>
              <option value="Non-Aktif">Non-Aktif</option>
            </select>
            <button
              onClick={() => {
                setSearch('');
                setFilterRole('Semua');
                setFilterKelas('Semua');
                setFilterStatus('Semua');
              }}
              disabled={!hasActiveFilter}
              className="h-8 lg:col-span-1 px-2 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Reset Filter"
            >
              Reset
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => {
                  setSelectedUserIds(prev => {
                    const next = new Set(prev);
                    if (allVisibleSelected) {
                      selectableFilteredIds.forEach(id => next.delete(id));
                    } else {
                      selectableFilteredIds.forEach(id => next.add(id));
                    }
                    return next;
                  });
                }}
                disabled={selectableFilteredIds.length === 0}
                className="text-[11px] font-semibold px-2.5 py-1 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {allVisibleSelected ? 'Batal Semua (Filter)' : 'Pilih Semua (Filter)'}
              </button>
              {selectedUserIds.size > 0 && (
                <>
                  <button
                    onClick={() => setSelectedUserIds(new Set())}
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    Kosongkan ({selectedUserIds.size})
                  </button>
                  <button
                    onClick={deleteSelectedUsers}
                    disabled={bulkDeleting}
                    className="text-[11px] px-2.5 py-1 rounded-md bg-red-500 text-white font-semibold hover:bg-red-600 disabled:opacity-50"
                  >
                    {bulkDeleting
                      ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Menghapus...</>
                      : <><i className="fas fa-trash mr-1" /> Hapus {selectedUserIds.size} User</>
                    }
                  </button>
                </>
              )}
            </div>
            {selectedUserIds.size > 0 && (
              <span className="text-[11px] text-slate-500 font-medium">
                {selectedUserIds.size} user dipilih
              </span>
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-center text-slate-400"><i className="fas fa-circle-notch fa-spin text-2xl" /></div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center text-slate-400 text-sm">
            <i className="fas fa-search text-xl mb-2 block" />
            User tidak ditemukan.
          </div>
        ) : (
          <>
            <div className="md:hidden flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
              {filtered.map(user => {
                const isSelfUser = user.user_id === session?.userID;
                const selected = selectedUserIds.has(user.user_id);
                const canManageUser = isSuperAdmin || !isProtectedUser(user);

                return (
                  <div key={user.user_id} className={`p-2.5 space-y-1.5 ${selected ? 'bg-blue-50/40' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 text-sm break-words leading-tight">{user.nama}</p>
                        <code className="inline-block mt-0.5 text-[11px] bg-slate-100 px-1.5 py-0.5 rounded break-all">{user.user_id}</code>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className={`badge ${roleBadge(user.role)}`}>{user.role}</span>
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-blue-500 cursor-pointer disabled:cursor-not-allowed"
                          checked={selected}
                          onChange={() => toggleSelectUser(user.user_id)}
                          disabled={isSelfUser || !canManageUser}
                          title={isSelfUser ? 'Akun Anda tidak bisa dipilih untuk hapus massal.' : !canManageUser ? 'Hanya Admin Utama yang berhak mengelola akun ini.' : 'Pilih user'}
                        />
                      </div>
                    </div>

                    {isSelfUser && (
                      <p className="text-[11px] text-slate-400">Akun Anda tidak bisa dihapus.</p>
                    )}
                    {!canManageUser && !isSelfUser && (
                      <p className="text-[11px] text-amber-600"><i className="fas fa-lock text-[10px] mr-1" />Akun dilindungi Admin Utama</p>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2 py-1">
                      <span className="font-mono truncate">
                        {(user.role === 'Guru' || user.role === 'Kepala Sekolah') && user.nip
                          ? `NIP: ${user.nip}`
                          : user.role === 'Siswa' && user.nis
                            ? `NIS: ${user.nis}`
                            : 'NIP/NIS: -'}
                      </span>
                      <span className="truncate font-medium text-slate-700">{user.kelas || '-'}</span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button onClick={() => canManageUser && toggleActive(user)}
                        disabled={!canManageUser}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-all ${!canManageUser ? 'opacity-60 cursor-not-allowed' : ''} ${user.is_active ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-600 hover:bg-red-200'}`}
                        title={!canManageUser ? 'Hanya Admin Utama yang berhak mengubah status akun ini' : ''}>
                        {user.is_active ? 'Aktif' : 'Non-Aktif'}
                      </button>
                      <div className="flex items-center gap-1.5">
                        {canManageUser ? (
                          <>
                            <button onClick={() => openEdit(user)} className="px-2 py-1 rounded-lg border border-amber-200 text-amber-600 hover:bg-amber-50 text-xs font-semibold transition-all">
                              <i className="fas fa-edit mr-1" /> Edit
                            </button>
                            <button
                              onClick={() => deleteUser(user.user_id)}
                              disabled={isSelfUser}
                              className="px-2 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <i className="fas fa-trash mr-1" /> Hapus
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded flex items-center gap-1">
                            <i className="fas fa-lock text-[10px]" /> Terproteksi
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overflow-x-auto">
              <table className="table-modern min-w-[820px]">
                <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                  <tr><th>Pilih</th><th>User ID</th><th>Nama</th><th>Role</th><th>NIP / NIS</th><th>Kelas/Mapel</th><th>Status</th><th>Aksi</th></tr>
                </thead>
                <tbody>
                  {filtered.map(user => {
                    const isSelfUser = user.user_id === session?.userID;
                    const selected = selectedUserIds.has(user.user_id);
                    const canManageUser = isSuperAdmin || !isProtectedUser(user);
                    return (
                      <tr key={user.user_id} className={selected ? 'bg-blue-50' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleSelectUser(user.user_id)}
                            disabled={isSelfUser || !canManageUser}
                            className="w-4 h-4 accent-blue-500 cursor-pointer disabled:cursor-not-allowed"
                            title={isSelfUser ? 'Akun Anda tidak bisa dipilih untuk hapus massal.' : !canManageUser ? 'Hanya Admin Utama yang berhak mengelola akun ini.' : 'Pilih user'}
                          />
                        </td>
                        <td><code className="text-xs bg-slate-100 px-2 py-1 rounded">{user.user_id}</code></td>
                        <td className="font-semibold text-slate-800 text-sm">
                          <div className="flex items-center gap-2">
                            <span>{user.nama}</span>
                            {isSelfUser && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Anda</span>}
                          </div>
                        </td>
                        <td><span className={`badge ${roleBadge(user.role)}`}>{user.role}</span></td>
                        <td className="text-sm text-slate-500">
                          {(user.role === 'Guru' || user.role === 'Kepala Sekolah') && user.nip
                            ? <span className="font-mono text-xs">{user.nip}</span>
                            : user.role === 'Siswa' && user.nis
                              ? <span className="font-mono text-xs">{user.nis}</span>
                              : <span className="text-slate-300">-</span>}
                        </td>
                        <td className="text-sm text-slate-500 max-w-[220px] truncate">{user.kelas || '-'}</td>
                        <td>
                          <button onClick={() => canManageUser && toggleActive(user)}
                            disabled={!canManageUser}
                            className={`px-3 py-1 rounded-full text-xs font-bold transition-all ${!canManageUser ? 'opacity-60 cursor-not-allowed' : ''} ${user.is_active ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-600 hover:bg-red-200'}`}
                            title={!canManageUser ? 'Hanya Admin Utama yang berhak mengubah status akun ini' : ''}>
                            {user.is_active ? 'Aktif' : 'Non-Aktif'}
                          </button>
                        </td>
                        <td>
                          <div className="flex items-center gap-1">
                            {canManageUser ? (
                              <>
                                <button onClick={() => openEdit(user)} className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-500 transition-all" title="Edit">
                                  <i className="fas fa-edit" />
                                </button>
                                <button
                                  onClick={() => deleteUser(user.user_id)}
                                  disabled={isSelfUser}
                                  className="p-1.5 rounded-lg hover:bg-red-50 text-red-500 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                                  title="Hapus"
                                >
                                  <i className="fas fa-trash" />
                                </button>
                              </>
                            ) : (
                              <span className="text-slate-300 px-2 py-1 flex items-center gap-1 text-xs" title="Hanya Admin Utama yang berhak mengedit/menghapus akun ini">
                                <i className="fas fa-lock" />
                              </span>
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
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  User ID / Username
                  {(form.role === 'Guru' || form.role === 'Kepala Sekolah') && <span className="text-blue-500 font-normal ml-1">(gunakan NIP)</span>}
                  {form.role === 'Siswa' && <span className="text-blue-500 font-normal ml-1">(gunakan NIS)</span>}
                </label>
                <input type="text" value={form.user_id || ''}
                  onChange={e => setForm(f => ({ ...f, user_id: e.target.value }))}
                  className="input-modern"
                  placeholder={(form.role === 'Guru' || form.role === 'Kepala Sekolah') ? 'Contoh: 197702142010011013' : form.role === 'Siswa' ? 'Contoh: 2026001' : 'User ID'}
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Nama Lengkap</label>
                <input type="text" value={form.nama || ''}
                  onChange={e => setForm(f => ({ ...f, nama: e.target.value }))}
                  className="input-modern" placeholder="Nama lengkap"
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              {(form.role === 'Guru' || form.role === 'Kepala Sekolah') && (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-slate-600 mb-1">NIP</label>
                  <input type="text" value={form.nip || ''}
                    onChange={e => setForm(f => ({ ...f, nip: e.target.value, user_id: e.target.value }))}
                    className="input-modern" placeholder="Contoh: 197702142010011013"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              {form.role === 'Siswa' && (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-slate-600 mb-1">NIS</label>
                  <input type="text" value={form.nis || ''}
                    onChange={e => setForm(f => ({ ...f, nis: e.target.value, user_id: e.target.value }))}
                    className="input-modern" placeholder="Contoh: 2026001"
                    style={{ userSelect: 'text' } as React.CSSProperties} />
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  Password
                  {form.role !== 'Admin' && form.role !== 'Super Admin' && !editUser && <span className="text-slate-400 font-normal ml-1">(default: smansasih)</span>}
                  {editUser && <span className="text-slate-400 font-normal ml-1">(kosongkan jika tidak diubah)</span>}
                </label>
                <input type="text" value={form.password || ''}
                  onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                  className="input-modern"
                  placeholder={editUser ? 'Kosongkan jika tidak diubah' : 'Default: smansasih'}
                  style={{ userSelect: 'text' } as React.CSSProperties} />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-600 mb-1">Role</label>
                <select value={form.role}
                  onChange={e => {
                    const nextRole = e.target.value as User['role'];
                    setForm(f => {
                      if (nextRole === 'Guru') {
                        return { ...f, role: nextRole, kelas: normalizeGuruAssignment(f.kelas) || '-' };
                      }
                      if (nextRole === 'Siswa') {
                        const nextKelas = String(f.kelas || '').trim();
                        return { ...f, role: nextRole, kelas: kelasOptions.includes(nextKelas) ? nextKelas : '-' };
                      }
                      return { ...f, role: nextRole, kelas: '-' };
                    });
                    if (nextRole === 'Guru') {
                      setGuruAssignMapel(listMapel[0] || '');
                      setGuruAssignKelas(listKelas[0] || '');
                    }
                  }}
                  className="input-modern">
                  <option value="Siswa">Siswa</option>
                  <option value="Guru">Guru</option>
                  {isSuperAdmin && <option value="Kepala Sekolah">Kepala Sekolah</option>}
                  {isSuperAdmin && <option value="Admin">Admin</option>}
                  {isSuperAdmin && <option value="Super Admin">Super Admin</option>}
                </select>
              </div>
              <div className={form.role === 'Guru' ? 'sm:col-span-2' : ''}>
                <label className="block text-sm font-semibold text-slate-600 mb-1">
                  {form.role === 'Siswa' ? 'Kelas' : form.role === 'Guru' ? 'Assignment Guru (Mapel/Kelas)' : 'Keterangan'}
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
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
                      <select
                        value={guruAssignMapel}
                        onChange={e => setGuruAssignMapel(e.target.value)}
                        className="input-modern"
                      >
                        <option value="">Pilih Mapel</option>
                        {guruMapelOptions.map(mapel => <option key={mapel} value={mapel}>{mapel}</option>)}
                      </select>
                      <select
                        value={guruAssignKelas}
                        onChange={e => setGuruAssignKelas(e.target.value)}
                        className="input-modern"
                      >
                        <option value="">Pilih Kelas</option>
                        {guruKelasOptions.map(kelas => <option key={kelas} value={kelas}>{kelas}</option>)}
                      </select>
                      <button
                        type="button"
                        onClick={addGuruAssignmentPair}
                        className="px-3 py-2 rounded-xl bg-blue-500 text-white text-sm font-semibold hover:bg-blue-600"
                      >
                        <i className="fas fa-plus mr-1" />
                        Tambah
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 min-h-[48px]">
                      {guruAssignmentPairs.length === 0 ? (
                        <span className="text-xs text-slate-400">Belum ada assignment mapel-kelas.</span>
                      ) : (
                        guruAssignmentPairs.map(pair => (
                          <span
                            key={`${pair.subject}:${pair.kelas}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-100 text-blue-700 text-xs font-semibold"
                          >
                            {pair.subject} - {pair.kelas}
                            <button
                              type="button"
                              onClick={() => removeGuruAssignmentPair(pair.subject, pair.kelas)}
                              className="text-blue-700 hover:text-blue-900"
                              title="Hapus assignment"
                            >
                              <i className="fas fa-times" />
                            </button>
                          </span>
                        ))
                      )}
                    </div>

                    <input type="text" value={form.kelas || '-'} readOnly className="input-modern bg-slate-50 text-slate-500" />
                    <p className="text-xs text-slate-500">
                      Assignment tersimpan otomatis dengan format <strong>Mapel:Kelas</strong>.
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

