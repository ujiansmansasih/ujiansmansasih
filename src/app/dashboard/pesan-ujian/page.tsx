'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SessionUser } from '@/types';
import { createAuthHeaders, isKepalaSekolahRole, isSuperAdminAccount } from '@/lib/role-access';
import { formatDateTimeWib } from '@/lib/timezone';
import KepsekMessageOverlay from '@/components/kepsek-message-overlay';
import {
  clampDurationSeconds,
  DEFAULT_KEPSEK_AVATAR_URL,
  DEFAULT_KEPSEK_DURATION_SECONDS,
  getKepsekMessageStatus,
  getTargetShortLabel,
  KEPSEK_MESSAGE_TEMPLATES,
  KEPSEK_TARGET_OPTIONS,
  MAX_KEPSEK_DURATION_SECONDS,
  MAX_KEPSEK_MESSAGE_LENGTH,
  MAX_KEPSEK_TITLE_LENGTH,
  MIN_KEPSEK_DURATION_SECONDS,
  resolveEffectiveKepsekPhotoUrl,
  type KepsekMessageItem,
  type KepsekMessagesConfig,
  type KepsekMessageStatus,
  type KepsekMessageTarget,
  type KepsekPhotoMode,
  type PublicKepsekMessageItem,
} from '@/lib/kepsek-message';

type RecipientOption = {
  user_id: string;
  nama: string;
  kelas: string;
};

type ActivationMode = 'draft' | 'send_now' | 'scheduled';

const STATUS_BADGE: Record<KepsekMessageStatus, { label: string; cls: string }> = {
  active: {
    label: 'Aktif & Terkirim',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  scheduled: {
    label: 'Terjadwal',
    cls: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  expired: {
    label: 'Berakhir',
    cls: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  draft: {
    label: 'Draf (Nonaktif)',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

function isoToWibDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

function wibDatetimeLocalToIso(localValue: string): string | null {
  const clean = String(localValue || '').trim();
  if (!clean) return null;
  const isoCandidate = `${clean}:00+07:00`;
  const d = new Date(isoCandidate);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export default function PesanUjianPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [config, setConfig] = useState<KepsekMessagesConfig>({
    photoMode: 'avatar',
    photoUrl: '',
    senderName: '',
    senderTitle: 'Kepala Sekolah',
    messages: [],
  });
  const [gurus, setGurus] = useState<RecipientOption[]>([]);
  const [siswas, setSiswas] = useState<RecipientOption[]>([]);

  const [senderNameInput, setSenderNameInput] = useState('');
  const [senderTitleInput, setSenderTitleInput] = useState('Kepala Sekolah');

  // Form Buat / Edit Pesan
  const [editingId, setEditingId] = useState<string | null>(null);
  const [titleInput, setTitleInput] = useState('Pesan Kepala Sekolah');
  const [messageInput, setMessageInput] = useState('');
  const [targetType, setTargetType] = useState<KepsekMessageTarget>('all');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [durationSeconds, setDurationSeconds] = useState<number>(DEFAULT_KEPSEK_DURATION_SECONDS);
  const [activationMode, setActivationMode] = useState<ActivationMode>('send_now');
  const [startAtLocal, setStartAtLocal] = useState('');
  const [endAtLocal, setEndAtLocal] = useState('');

  // Pencarian penerima tertentu
  const [recipientSearch, setRecipientSearch] = useState('');
  const [siswaClassFilter, setSiswaClassFilter] = useState('');

  // Umpan balik & Preview
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [photoInfoText, setPhotoInfoText] = useState('');
  const [previewMessages, setPreviewMessages] = useState<PublicKepsekMessageItem[]>([]);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const loadData = useCallback(async (s: SessionUser) => {
    setLoading(true);
    try {
      const res = await fetch('/api/pesan-ujian', {
        cache: 'no-store',
        headers: createAuthHeaders(s),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        config?: KepsekMessagesConfig;
        defaultSenderName?: string;
        recipients?: { gurus?: RecipientOption[]; siswas?: RecipientOption[] };
      };
      if (!res.ok || !data.success || !data.config) {
        showToast('error', data.message || 'Gagal memuat data Pesan Ujian.');
        return;
      }

      setConfig(data.config);
      setSenderNameInput(data.config.senderName || data.defaultSenderName || s.username || 'Kepala Sekolah');
      setSenderTitleInput(data.config.senderTitle || 'Kepala Sekolah');
      setGurus(data.recipients?.gurus || []);
      setSiswas(data.recipients?.siswas || []);
    } catch {
      showToast('error', 'Terjadi kesalahan saat memuat data Pesan Ujian.');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    if (!isKepalaSekolahRole(s.role) && !isSuperAdminAccount(s.role, s.userID)) {
      return;
    }
    setSession(s);
    void loadData(s);
  }, [loadData]);

  const recipientMap = useMemo(() => {
    const map = new Map<string, RecipientOption>();
    for (const g of gurus) map.set(g.user_id.toLowerCase(), g);
    for (const s of siswas) map.set(s.user_id.toLowerCase(), s);
    return map;
  }, [gurus, siswas]);

  const availableSiswaClasses = useMemo(() => {
    const set = new Set<string>();
    for (const s of siswas) {
      if (s.kelas && s.kelas !== '-') set.add(s.kelas);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' }));
  }, [siswas]);

  const activeSpecificPool = useMemo(() => {
    if (targetType === 'specific_guru') return gurus;
    if (targetType === 'specific_siswa') return siswas;
    return [];
  }, [gurus, siswas, targetType]);

  const filteredRecipients = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    return activeSpecificPool.filter((person) => {
      if (targetType === 'specific_siswa' && siswaClassFilter && person.kelas !== siswaClassFilter) {
        return false;
      }
      if (!q) return true;
      return (
        person.nama.toLowerCase().includes(q) ||
        person.user_id.toLowerCase().includes(q) ||
        person.kelas.toLowerCase().includes(q)
      );
    });
  }, [activeSpecificPool, recipientSearch, siswaClassFilter, targetType]);

  const activeMessageCount = useMemo(
    () => config.messages.filter((m) => getKepsekMessageStatus(m) === 'active').length,
    [config.messages]
  );

  function resetComposer() {
    setEditingId(null);
    setTitleInput('Pesan Kepala Sekolah');
    setMessageInput('');
    setTargetType('all');
    setSelectedUserIds([]);
    setDurationSeconds(DEFAULT_KEPSEK_DURATION_SECONDS);
    setActivationMode('send_now');
    setStartAtLocal('');
    setEndAtLocal('');
    setRecipientSearch('');
    setSiswaClassFilter('');
  }

  function applyTemplate(tplId: string) {
    const tpl = KEPSEK_MESSAGE_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setTitleInput(tpl.title);
    setMessageInput(tpl.message);
    setTargetType(tpl.targetType);
    setDurationSeconds(tpl.durationSeconds);
    if (tpl.targetType !== 'specific_guru' && tpl.targetType !== 'specific_siswa') {
      setSelectedUserIds([]);
    }
    setRecipientSearch('');
    setSiswaClassFilter('');
  }

  function startEditMessage(item: KepsekMessageItem) {
    setEditingId(item.id);
    setTitleInput(item.title || 'Pesan Kepala Sekolah');
    setMessageInput(item.message);
    setTargetType(item.targetType);
    setSelectedUserIds(item.targetUserIds || []);
    setDurationSeconds(clampDurationSeconds(item.durationSeconds));

    if (!item.isActive) {
      setActivationMode('draft');
    } else if (item.startAt && new Date(item.startAt).getTime() > Date.now()) {
      setActivationMode('scheduled');
    } else {
      setActivationMode('send_now');
    }
    setStartAtLocal(isoToWibDatetimeLocal(item.startAt));
    setEndAtLocal(isoToWibDatetimeLocal(item.endAt));
    setRecipientSearch('');
    setSiswaClassFilter('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function toggleRecipientId(uid: string) {
    setSelectedUserIds((prev) => {
      const exists = prev.some((id) => id.toLowerCase() === uid.toLowerCase());
      if (exists) {
        return prev.filter((id) => id.toLowerCase() !== uid.toLowerCase());
      }
      return [...prev, uid];
    });
  }

  function selectAllFilteredRecipients() {
    setSelectedUserIds((prev) => {
      const map = new Map<string, string>();
      for (const id of prev) map.set(id.toLowerCase(), id);
      for (const p of filteredRecipients) map.set(p.user_id.toLowerCase(), p.user_id);
      return Array.from(map.values());
    });
  }

  function clearSelectedRecipients() {
    setSelectedUserIds([]);
  }

  async function handlePhotoUpload(file: File | null) {
    if (!file || !session) return;
    setUploadingPhoto(true);
    setPhotoInfoText('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('userID', session.userID);
      fd.append('token', session.token);

      const res = await fetch('/api/pesan-ujian/upload-photo', {
        method: 'POST',
        headers: createAuthHeaders(session),
        body: fd,
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        url?: string;
        info?: { originalKB?: number; compressedKB?: number; width?: number; height?: number };
      };
      if (!res.ok || !data.success || !data.url) {
        showToast('error', data.message || 'Gagal mengunggah foto Kepala Sekolah.');
        return;
      }

      setConfig((prev) => ({ ...prev, photoMode: 'real', photoUrl: data.url || '' }));
      if (data.info) {
        setPhotoInfoText(
          `Foto dioptimasi ke ${data.info.compressedKB ?? '?'} KB WebP (${data.info.width ?? '?'}×${data.info.height ?? '?'} px)`
        );
      }
      showToast('success', 'Foto riil Kepala Sekolah berhasil diperbarui dan diaktifkan.');
    } catch {
      showToast('error', 'Terjadi kesalahan saat mengunggah foto.');
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDeletePhoto() {
    if (!session || !config.photoUrl) return;
    if (!confirm('Hapus foto wajah Kepala Sekolah saat ini?')) return;
    setUploadingPhoto(true);
    try {
      const res = await fetch('/api/pesan-ujian/upload-photo', {
        method: 'DELETE',
        headers: createAuthHeaders(session),
      });
      const data = (await res.json()) as { success?: boolean; message?: string };
      if (!res.ok || !data.success) {
        showToast('error', data.message || 'Gagal menghapus foto.');
        return;
      }
      setConfig((prev) => ({ ...prev, photoMode: 'avatar', photoUrl: '' }));
      setPhotoInfoText('');
      showToast('success', 'Foto riil dihapus. Tampilan otomatis memakai Foto Avatar.');
    } catch {
      showToast('error', 'Terjadi kesalahan saat menghapus foto.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSelectPhotoMode(nextMode: KepsekPhotoMode) {
    if (!session) return;
    if (nextMode === 'real' && !config.photoUrl) {
      fileInputRef.current?.click();
      return;
    }
    if (config.photoMode === nextMode) return;
    setSavingProfile(true);
    try {
      const res = await fetch('/api/pesan-ujian', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...createAuthHeaders(session),
        },
        body: JSON.stringify({
          action: 'update_profile',
          photoMode: nextMode,
          senderName: senderNameInput.trim(),
          senderTitle: senderTitleInput.trim() || 'Kepala Sekolah',
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        config?: KepsekMessagesConfig;
      };
      if (!res.ok || !data.success || !data.config) {
        showToast('error', data.message || 'Gagal mengganti mode foto.');
        return;
      }
      setConfig(data.config);
      showToast(
        'success',
        nextMode === 'avatar'
          ? 'Berhasil beralih ke Foto Avatar (Pria Berdasi & Berkacamata).'
          : 'Berhasil beralih ke Foto Riil Kepala Sekolah.'
      );
    } catch {
      showToast('error', 'Gagal mengganti mode foto.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveProfile() {
    if (!session) return;
    setSavingProfile(true);
    try {
      const res = await fetch('/api/pesan-ujian', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...createAuthHeaders(session),
        },
        body: JSON.stringify({
          action: 'update_profile',
          photoMode: config.photoMode,
          senderName: senderNameInput.trim(),
          senderTitle: senderTitleInput.trim() || 'Kepala Sekolah',
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        config?: KepsekMessagesConfig;
      };
      if (!res.ok || !data.success || !data.config) {
        showToast('error', data.message || 'Gagal menyimpan profil pengirim.');
        return;
      }
      setConfig(data.config);
      showToast('success', 'Profil pengirim Kepala Sekolah berhasil disimpan.');
    } catch {
      showToast('error', 'Gagal menyimpan profil pengirim.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;

    const cleanMessage = messageInput.trim();
    if (!cleanMessage) {
      showToast('error', 'Isi pesan wajib diisi.');
      return;
    }

    if (
      (targetType === 'specific_guru' || targetType === 'specific_siswa') &&
      selectedUserIds.length === 0
    ) {
      showToast(
        'error',
        targetType === 'specific_guru'
          ? 'Pilih minimal 1 guru penerima.'
          : 'Pilih minimal 1 siswa penerima.'
      );
      return;
    }

    let startAtIso: string | null = null;
    if (activationMode === 'scheduled') {
      startAtIso = wibDatetimeLocalToIso(startAtLocal);
      if (!startAtIso) {
        showToast('error', 'Isi waktu Mulai Aktif (WIB) untuk pesan terjadwal.');
        return;
      }
    }

    const endAtIso = activationMode === 'draft' ? null : wibDatetimeLocalToIso(endAtLocal);
    if (startAtIso && endAtIso && new Date(endAtIso).getTime() <= new Date(startAtIso).getTime()) {
      showToast('error', 'Waktu Berakhir harus lebih lambat dari Waktu Mulai Aktif.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/pesan-ujian', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...createAuthHeaders(session),
        },
        body: JSON.stringify({
          action: 'save_message',
          id: editingId || undefined,
          title: titleInput.trim() || 'Pesan Kepala Sekolah',
          message: cleanMessage,
          targetType,
          targetUserIds:
            targetType === 'specific_guru' || targetType === 'specific_siswa'
              ? selectedUserIds
              : [],
          durationSeconds: clampDurationSeconds(durationSeconds),
          isActive: activationMode !== 'draft',
          startAt: startAtIso,
          endAt: endAtIso,
          senderName: senderNameInput.trim(),
          senderTitle: senderTitleInput.trim() || 'Kepala Sekolah',
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        config?: KepsekMessagesConfig;
      };
      if (!res.ok || !data.success || !data.config) {
        showToast('error', data.message || 'Gagal menyimpan pesan.');
        return;
      }
      setConfig(data.config);
      resetComposer();
      showToast(
        'success',
        activationMode === 'draft'
          ? 'Pesan berhasil disimpan sebagai draf (belum ditampilkan ke pengguna).'
          : activationMode === 'scheduled'
            ? 'Pesan berhasil dijadwalkan untuk tampil otomatis sesuai waktu aktivasi.'
            : 'Pesan berhasil diaktifkan dan dikirim.'
      );
    } catch {
      showToast('error', 'Terjadi kesalahan saat menyimpan pesan.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(item: KepsekMessageItem) {
    if (!session) return;
    setBusyMessageId(item.id);
    try {
      const nextActive = !item.isActive;
      const res = await fetch('/api/pesan-ujian', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...createAuthHeaders(session),
        },
        body: JSON.stringify({
          action: 'toggle_active',
          id: item.id,
          isActive: nextActive,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        config?: KepsekMessagesConfig;
      };
      if (!res.ok || !data.success || !data.config) {
        showToast('error', data.message || 'Gagal memperbarui status pesan.');
        return;
      }
      setConfig(data.config);
      showToast(
        'success',
        nextActive
          ? 'Pesan diaktifkan dan dikirim ke penerima target.'
          : 'Pesan dinonaktifkan (tidak lagi tampil ke pengguna).'
      );
    } catch {
      showToast('error', 'Gagal memperbarui status pesan.');
    } finally {
      setBusyMessageId(null);
    }
  }

  async function handleDeleteMessage(item: KepsekMessageItem) {
    if (!session) return;
    if (!confirm(`Hapus pesan "${item.title || 'Pesan Kepala Sekolah'}"?`)) return;
    setBusyMessageId(item.id);
    try {
      const res = await fetch(`/api/pesan-ujian?id=${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers: createAuthHeaders(session),
      });
      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        config?: KepsekMessagesConfig;
      };
      if (!res.ok || !data.success || !data.config) {
        showToast('error', data.message || 'Gagal menghapus pesan.');
        return;
      }
      setConfig(data.config);
      if (editingId === item.id) resetComposer();
      showToast('success', 'Pesan berhasil dihapus.');
    } catch {
      showToast('error', 'Gagal menghapus pesan.');
    } finally {
      setBusyMessageId(null);
    }
  }

  function triggerPreviewFromDraft() {
    const previewText =
      messageInput.trim() ||
      KEPSEK_MESSAGE_TEMPLATES[0].message;
    setPreviewMessages([
      {
        id: `preview-${Date.now()}`,
        title: titleInput.trim() || 'Pesan Kepala Sekolah',
        message: previewText,
        targetType,
        durationSeconds: clampDurationSeconds(durationSeconds),
        activatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        senderName: senderNameInput.trim() || config.senderName || 'Kepala Sekolah',
        senderTitle: senderTitleInput.trim() || config.senderTitle || 'Kepala Sekolah',
        photoUrl: resolveEffectiveKepsekPhotoUrl(config),
      },
    ]);
  }

  function triggerPreviewFromItem(item: KepsekMessageItem) {
    setPreviewMessages([
      {
        id: `preview-${item.id}-${Date.now()}`,
        title: item.title || 'Pesan Kepala Sekolah',
        message: item.message,
        targetType: item.targetType,
        durationSeconds: clampDurationSeconds(item.durationSeconds),
        activatedAt: item.activatedAt || item.updatedAt,
        updatedAt: item.updatedAt,
        senderName: item.senderName || config.senderName || 'Kepala Sekolah',
        senderTitle: item.senderTitle || config.senderTitle || 'Kepala Sekolah',
        photoUrl: resolveEffectiveKepsekPhotoUrl(config),
      },
    ]);
  }

  return (
    <div className="space-y-4 pb-8">
      {previewMessages.length > 0 && (
        <KepsekMessageOverlay
          messages={previewMessages}
          context="preview"
          recordSeenInSession={false}
          onAllDismissed={() => setPreviewMessages([])}
        />
      )}

      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20 flex-shrink-0">
            <i className="fas fa-bullhorn text-lg" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-800 font-heading leading-tight">
              Pesan Ujian Kepala Sekolah
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Kirim pesan bergaya notifikasi modern dengan foto asli Kepala Sekolah. Pesan hanya tampil setelah diaktifkan &amp; dikirim.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>{activeMessageCount} Pesan Aktif</span>
          </span>
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 text-xs font-bold shadow-sm transition-colors"
          >
            <i className="fas fa-external-link-alt text-[11px]" />
            <span>Buka Get Started</span>
          </a>
          <button
            type="button"
            onClick={triggerPreviewFromDraft}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition-colors"
          >
            <i className="fas fa-eye text-cyan-300" />
            <span>Preview Notif</span>
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3 shadow-sm ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <i className={`fas ${toast.type === 'success' ? 'fa-check-circle text-emerald-600' : 'fa-exclamation-circle text-rose-600'}`} />
            <span>{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <i className="fas fa-times" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm">
          <i className="fas fa-circle-notch fa-spin text-2xl text-blue-500 mb-2 block" />
          Memuat pengaturan &amp; daftar Pesan Ujian...
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Kolom Kiri: Profil & Foto Asli Kepala Sekolah + Composer */}
          <div className="xl:col-span-7 space-y-4">
            {/* Profil & Pilihan Foto (Foto Avatar vs Foto Riil) */}
            <section className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <i className="fas fa-id-badge text-cyan-600 text-sm" />
                  <h2 className="text-sm font-bold text-slate-800 font-heading">
                    Foto Profil &amp; Identitas Pengirim
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-cyan-700 bg-cyan-50 border border-cyan-200 px-2.5 py-0.5 rounded-full">
                  Aktif: {config.photoMode === 'avatar' ? 'Foto Avatar' : 'Foto Riil'}
                </span>
              </div>

              {/* Pilihan Mode Foto: Avatar vs Foto Riil */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={savingProfile || uploadingPhoto}
                  onClick={() => void handleSelectPhotoMode('avatar')}
                  className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                    config.photoMode === 'avatar'
                      ? 'border-cyan-500 bg-cyan-50/70 ring-1 ring-cyan-500/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <img
                    src={DEFAULT_KEPSEK_AVATAR_URL}
                    alt="Avatar Kepala Sekolah Pria Berdasi & Berkacamata"
                    className="w-12 h-12 rounded-xl object-cover object-top border border-cyan-200 flex-shrink-0 bg-slate-900"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-800">Foto Avatar</span>
                      {config.photoMode === 'avatar' && (
                        <span className="text-[10px] font-bold text-cyan-700 bg-white px-2 py-0.5 rounded-full border border-cyan-200">
                          Dipilih
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      Pria berdasi &amp; berkacamata (0 KB kuota Storage).
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={savingProfile || uploadingPhoto}
                  onClick={() => void handleSelectPhotoMode('real')}
                  className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                    config.photoMode === 'real'
                      ? 'border-blue-500 bg-blue-50/70 ring-1 ring-blue-500/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center flex-shrink-0">
                    {config.photoUrl ? (
                      <img
                        src={config.photoUrl}
                        alt="Foto Riil Kepala Sekolah"
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <i className="fas fa-camera text-slate-400 text-base" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-800">Foto Riil / Asli</span>
                      {config.photoMode === 'real' && (
                        <span className="text-[10px] font-bold text-blue-700 bg-white px-2 py-0.5 rounded-full border border-blue-200">
                          Dipilih
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {config.photoUrl
                        ? 'Foto wajah asli Kepala Sekolah (terkompres WebP).'
                        : 'Klik untuk unggah foto wajah asli Kepala Sekolah.'}
                    </p>
                  </div>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 pt-1">
                <div className="relative flex-shrink-0">
                  <div className="w-20 h-20 rounded-2xl overflow-hidden bg-slate-900 border-2 border-cyan-200 shadow-sm flex items-center justify-center">
                    <img
                      src={resolveEffectiveKepsekPhotoUrl(config)}
                      alt="Preview Foto Kepala Sekolah"
                      className="w-full h-full object-cover object-top"
                    />
                  </div>

                  <p className={`mt-2 text-[11px] font-semibold px-3 py-2 rounded-xl border ${
                    targetType === 'all'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}>
                    <i className={`fas ${targetType === 'all' ? 'fa-globe' : 'fa-user-lock'} mr-1.5`} />
                    {targetType === 'all'
                      ? 'Target ini tampil langsung saat akses pertama di halaman Get Started (sebelum login) dan untuk seluruh pengguna.'
                      : 'Target khusus hanya tampil setelah pengguna terkait login ke akunnya (tidak tampil di halaman Get Started sebelum login demi privasi). Pilih "Seluruh User (Guru & Siswa)" agar tampil di Get Started.'}
                  </p>
                </div>

                <div className="flex-1 min-w-0 space-y-2 w-full">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handlePhotoUpload(e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      disabled={uploadingPhoto}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm transition-colors"
                    >
                      <i className={`fas ${uploadingPhoto ? 'fa-circle-notch fa-spin' : 'fa-camera'}`} />
                      <span>{config.photoUrl ? 'Ganti Foto Riil' : 'Upload Foto Riil'}</span>
                    </button>

                    {config.photoUrl && (
                      <button
                        type="button"
                        disabled={uploadingPhoto}
                        onClick={() => void handleDeletePhoto()}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors"
                      >
                        <i className="fas fa-trash-alt text-[11px]" />
                        <span>Hapus Foto Riil</span>
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Anda bebas berganti antara <strong>Foto Avatar</strong> dan <strong>Foto Riil</strong> kapan saja. Foto riil otomatis dikompres ke WebP (&le; 48 KB) &amp; foto lama dihapus otomatis.
                  </p>
                  {photoInfoText && (
                    <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 inline-block">
                      <i className="fas fa-check-circle mr-1" />
                      {photoInfoText}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-slate-100">
                <div className="sm:col-span-6">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Nama Pengirim
                  </label>
                  <input
                    type="text"
                    value={senderNameInput}
                    onChange={(e) => setSenderNameInput(e.target.value)}
                    placeholder="Nama Lengkap Kepala Sekolah"
                    maxLength={100}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Jabatan / Label
                  </label>
                  <input
                    type="text"
                    value={senderTitleInput}
                    onChange={(e) => setSenderTitleInput(e.target.value)}
                    placeholder="Kepala Sekolah"
                    maxLength={80}
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
                <div className="sm:col-span-2 flex items-end">
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={() => void handleSaveProfile()}
                    className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors disabled:opacity-60"
                  >
                    {savingProfile ? '...' : 'Simpan'}
                  </button>
                </div>
              </div>
            </section>

            {/* Form Buat / Edit Pesan */}
            <section className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <i className={`fas ${editingId ? 'fa-pen-to-square text-amber-600' : 'fa-paper-plane text-blue-600'} text-sm`} />
                  <h2 className="text-sm font-bold text-slate-800 font-heading">
                    {editingId ? 'Edit Pesan Kepala Sekolah' : 'Buat & Kirim Pesan Baru'}
                  </h2>
                </div>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetComposer}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200"
                  >
                    <i className="fas fa-times mr-1" /> Batal Edit
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveMessage} className="space-y-4">
                {/* Template Cepat */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="text-xs font-bold text-slate-700">
                      <i className="fas fa-wand-magic-sparkles text-cyan-600 mr-1.5" />
                      Template Teks Cepat (Klik untuk memakai lalu edit bebas)
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {KEPSEK_MESSAGE_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyTemplate(tpl.id)}
                        className="text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 text-slate-700 transition-colors text-left"
                        title={tpl.message}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>

                  <p className={`mt-2 text-[11px] font-semibold px-3 py-2 rounded-xl border ${
                    targetType === 'all'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}>
                    <i className={`fas ${targetType === 'all' ? 'fa-globe' : 'fa-user-lock'} mr-1.5`} />
                    {targetType === 'all'
                      ? 'Target ini tampil langsung saat akses pertama di halaman Get Started (sebelum login) dan untuk seluruh pengguna.'
                      : 'Target khusus hanya tampil setelah pengguna terkait login ke akunnya (tidak tampil di halaman Get Started sebelum login demi privasi). Pilih "Seluruh User (Guru & Siswa)" agar tampil di Get Started.'}
                  </p>
                </div>

                {/* Judul & Isi Pesan */}
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Judul Notifikasi
                    </label>
                    <input
                      type="text"
                      value={titleInput}
                      onChange={(e) => setTitleInput(e.target.value)}
                      maxLength={MAX_KEPSEK_TITLE_LENGTH}
                      placeholder="Pesan Kepala Sekolah"
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700">
                        Isi Pesan (dapat diedit langsung)
                      </label>
                      <div className="flex items-center gap-2">
                        {messageInput && (
                          <button
                            type="button"
                            onClick={() => setMessageInput('')}
                            className="text-[11px] text-slate-500 hover:text-rose-600 font-semibold"
                          >
                            Bersihkan teks
                          </button>
                        )}
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {messageInput.length}/{MAX_KEPSEK_MESSAGE_LENGTH}
                        </span>
                      </div>
                    </div>
                    <textarea
                      rows={4}
                      value={messageInput}
                      onChange={(e) => setMessageInput(e.target.value)}
                      maxLength={MAX_KEPSEK_MESSAGE_LENGTH}
                      placeholder="Tulis atau pilih template pesan Kepala Sekolah..."
                      className="w-full p-3 rounded-xl border border-slate-200 text-xs sm:text-sm text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 resize-y"
                    />
                  </div>

                  <p className={`mt-2 text-[11px] font-semibold px-3 py-2 rounded-xl border ${
                    targetType === 'all'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}>
                    <i className={`fas ${targetType === 'all' ? 'fa-globe' : 'fa-user-lock'} mr-1.5`} />
                    {targetType === 'all'
                      ? 'Target ini tampil langsung saat akses pertama di halaman Get Started (sebelum login) dan untuk seluruh pengguna.'
                      : 'Target khusus hanya tampil setelah pengguna terkait login ke akunnya (tidak tampil di halaman Get Started sebelum login demi privasi). Pilih "Seluruh User (Guru & Siswa)" agar tampil di Get Started.'}
                  </p>
                </div>

                {/* Filter Target Penerima */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Filter Target Penerima
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {KEPSEK_TARGET_OPTIONS.map((opt) => {
                      const active = targetType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setTargetType(opt.value);
                            if (opt.value !== 'specific_guru' && opt.value !== 'specific_siswa') {
                              setSelectedUserIds([]);
                            } else if (opt.value !== targetType) {
                              setSelectedUserIds([]);
                            }
                            setRecipientSearch('');
                            setSiswaClassFilter('');
                          }}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            active
                              ? 'border-blue-500 bg-blue-50/70 ring-1 ring-blue-500/30'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-bold ${active ? 'text-blue-800' : 'text-slate-700'}`}>
                              {opt.label}
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 ${
                                active ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300'
                              }`}
                            >
                              {active && <i className="fas fa-check text-[9px]" />}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1 leading-snug">{opt.description}</p>
                        </button>
                      );
                    })}
                  </div>

                  <p className={`mt-2 text-[11px] font-semibold px-3 py-2 rounded-xl border ${
                    targetType === 'all'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}>
                    <i className={`fas ${targetType === 'all' ? 'fa-globe' : 'fa-user-lock'} mr-1.5`} />
                    {targetType === 'all'
                      ? 'Target ini tampil langsung saat akses pertama di halaman Get Started (sebelum login) dan untuk seluruh pengguna.'
                      : 'Target khusus hanya tampil setelah pengguna terkait login ke akunnya (tidak tampil di halaman Get Started sebelum login demi privasi). Pilih "Seluruh User (Guru & Siswa)" agar tampil di Get Started.'}
                  </p>
                </div>

                {/* Picker Guru / Siswa Tertentu */}
                {(targetType === 'specific_guru' || targetType === 'specific_siswa') && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-blue-900">
                        {targetType === 'specific_guru' ? 'Pilih Guru Penerima' : 'Pilih Siswa Penerima'} ({selectedUserIds.length} dipilih)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={selectAllFilteredRecipients}
                          className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 hover:bg-blue-50"
                        >
                          Pilih Hasil Filter
                        </button>
                        {selectedUserIds.length > 0 && (
                          <button
                            type="button"
                            onClick={clearSelectedRecipients}
                            className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50"
                          >
                            Kosongkan
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={recipientSearch}
                        onChange={(e) => setRecipientSearch(e.target.value)}
                        placeholder={
                          targetType === 'specific_guru'
                            ? 'Cari nama guru / ID / mapel...'
                            : 'Cari nama siswa / NIS / kelas...'
                        }
                        className="flex-1 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                      {targetType === 'specific_siswa' && (
                        <select
                          value={siswaClassFilter}
                          onChange={(e) => setSiswaClassFilter(e.target.value)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                        >
                          <option value="">Semua Kelas</option>
                          {availableSiswaClasses.map((cls) => (
                            <option key={cls} value={cls}>
                              {cls}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="max-h-48 overflow-y-auto bg-white rounded-lg border border-slate-200 divide-y divide-slate-100">
                      {filteredRecipients.length === 0 ? (
                        <p className="p-3 text-center text-xs text-slate-400">
                          Tidak ada penerima yang cocok.
                        </p>
                      ) : (
                        filteredRecipients.map((person) => {
                          const checked = selectedUserIds.some(
                            (id) => id.toLowerCase() === person.user_id.toLowerCase()
                          );
                          return (
                            <label
                              key={person.user_id}
                              className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer text-xs hover:bg-slate-50 ${
                                checked ? 'bg-blue-50/60' : ''
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleRecipientId(person.user_id)}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-slate-800 truncate">{person.nama}</p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  ID: {person.user_id} {person.kelas !== '-' ? `• ${person.kelas}` : ''}
                                </p>
                              </div>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* Kontrol Aktivasi & Jadwal Tampil */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <label className="block text-xs font-bold text-slate-700">
                    Kapan Pesan Diaktifkan &amp; Dikirim
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setActivationMode('send_now')}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        activationMode === 'send_now'
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-bold flex items-center gap-1.5">
                        <i className="fas fa-bolt text-emerald-600" />
                        <span>Aktifkan &amp; Kirim</span>
                      </p>
                      <p className="text-[10.5px] opacity-80 mt-0.5">Langsung tampil sekarang</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActivationMode('scheduled')}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        activationMode === 'scheduled'
                          ? 'border-blue-500 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-bold flex items-center gap-1.5">
                        <i className="fas fa-clock text-blue-600" />
                        <span>Jadwalkan Aktif</span>
                      </p>
                      <p className="text-[10.5px] opacity-80 mt-0.5">Tampil pada jam tertentu</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActivationMode('draft')}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        activationMode === 'draft'
                          ? 'border-slate-500 bg-slate-200/70 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-bold flex items-center gap-1.5">
                        <i className="fas fa-pause-circle text-slate-600" />
                        <span>Simpan Draf</span>
                      </p>
                      <p className="text-[10.5px] opacity-80 mt-0.5">Belum tampil ke pengguna</p>
                    </button>
                  </div>

                  {activationMode !== 'draft' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      {activationMode === 'scheduled' && (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Mulai Aktif (WIB)
                          </label>
                          <input
                            type="datetime-local"
                            value={startAtLocal}
                            onChange={(e) => setStartAtLocal(e.target.value)}
                            className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800"
                            required
                          />
                        </div>
                      )}
                      <div className={activationMode === 'scheduled' ? '' : 'sm:col-span-2'}>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Berakhir Otomatis Pada (Opsional, WIB)
                        </label>
                        <input
                          type="datetime-local"
                          value={endAtLocal}
                          onChange={(e) => setEndAtLocal(e.target.value)}
                          className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800"
                        />
                      </div>
                    </div>
                  )}

                  {/* Durasi Auto-Hide */}
                  <div className="pt-1 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-700">
                        Durasi Notif Tampil Sebelum Hilang Otomatis
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Setelah {durationSeconds} detik, notif hilang halus dan halaman kembali bersih.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[5, 8, 10, 12, 15].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setDurationSeconds(sec)}
                          className={`h-8 px-2.5 rounded-lg text-xs font-bold border transition-colors ${
                            durationSeconds === sec
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                      <input
                        type="number"
                        min={MIN_KEPSEK_DURATION_SECONDS}
                        max={MAX_KEPSEK_DURATION_SECONDS}
                        value={durationSeconds}
                        onChange={(e) => setDurationSeconds(clampDurationSeconds(e.target.value))}
                        className="w-14 h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-center font-bold"
                        aria-label="Durasi tampil detik"
                      />
                    </div>
                  </div>

                  <p className={`mt-2 text-[11px] font-semibold px-3 py-2 rounded-xl border ${
                    targetType === 'all'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}>
                    <i className={`fas ${targetType === 'all' ? 'fa-globe' : 'fa-user-lock'} mr-1.5`} />
                    {targetType === 'all'
                      ? 'Target ini tampil langsung saat akses pertama di halaman Get Started (sebelum login) dan untuk seluruh pengguna.'
                      : 'Target khusus hanya tampil setelah pengguna terkait login ke akunnya (tidak tampil di halaman Get Started sebelum login demi privasi). Pilih "Seluruh User (Guru & Siswa)" agar tampil di Get Started.'}
                  </p>
                </div>

                {toast && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                      toast.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    <i className={`fas ${toast.type === 'success' ? 'fa-check-circle text-emerald-600' : 'fa-exclamation-circle text-rose-600'}`} />
                    <span>{toast.text}</span>
                  </div>
                )}

                {/* Tombol Submit */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={triggerPreviewFromDraft}
                    className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors"
                  >
                    <i className="fas fa-eye text-cyan-600 mr-1.5" />
                    Preview Desain Notif
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="h-10 px-5 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-md shadow-blue-600/20 transition-all"
                  >
                    <i className={`fas ${saving ? 'fa-circle-notch fa-spin' : activationMode === 'draft' ? 'fa-save' : 'fa-paper-plane'} mr-1.5`} />
                    {saving
                      ? 'Menyimpan...'
                      : editingId
                        ? 'Simpan Perubahan'
                        : activationMode === 'draft'
                          ? 'Simpan Sebagai Draf'
                          : activationMode === 'scheduled'
                            ? 'Jadwalkan Pesan'
                            : 'Aktifkan & Kirim Pesan'}
                  </button>
                </div>
              </form>
            </section>
          </div>

          {/* Kolom Kanan: Daftar Pesan & Kontrol Aktivasi */}
          <div className="xl:col-span-5 space-y-3">
            <section className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-3">
                <div className="flex items-center gap-2">
                  <i className="fas fa-inbox text-blue-600 text-sm" />
                  <h2 className="text-sm font-bold text-slate-800 font-heading">
                    Daftar Pesan ({config.messages.length})
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500">Maks 12 pesan terbaru</span>
              </div>

              {config.messages.length === 0 ? (
                <div className="py-10 text-center text-slate-400 space-y-2">
                  <i className="fas fa-comment-slash text-3xl block" />
                  <p className="text-xs font-semibold text-slate-600">
                    Belum ada pesan Kepala Sekolah yang dibuat.
                  </p>
                  <p className="text-[11px]">
                    Gunakan template cepat atau tulis pesan di sebelah kiri, lalu klik <strong>Aktifkan &amp; Kirim Pesan</strong> agar tampil ke pengguna.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {config.messages.map((item) => {
                    const status = getKepsekMessageStatus(item);
                    const badge = STATUS_BADGE[status];
                    const busy = busyMessageId === item.id;
                    const recipientPreviewNames = item.targetUserIds
                      .slice(0, 3)
                      .map((uid) => recipientMap.get(uid.toLowerCase())?.nama || uid);

                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 transition-all ${
                          status === 'active'
                            ? 'border-emerald-200 bg-emerald-50/25'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}>
                              {badge.label}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                              {getTargetShortLabel(item.targetType)}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-50 text-cyan-800 border border-cyan-200 tabular-nums">
                              {item.durationSeconds} dtk
                            </span>
                            {status === 'active' && item.targetType === 'all' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                Tampil di Get Started
                              </span>
                            )}
                          </div>
                        </div>

                        <div>
                          <p className="text-xs font-bold text-slate-800">{item.title || 'Pesan Kepala Sekolah'}</p>
                          <p className="text-xs text-slate-600 mt-1 whitespace-pre-line leading-relaxed">
                            {item.message}
                          </p>
                        </div>

                        {item.targetUserIds.length > 0 && (
                          <p className="text-[11px] text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-2.5 py-1">
                            Penerima ({item.targetUserIds.length}): {recipientPreviewNames.join(', ')}
                            {item.targetUserIds.length > 3 ? ` +${item.targetUserIds.length - 3} lainnya` : ''}
                          </p>
                        )}

                        <div className="text-[10.5px] text-slate-400 space-y-0.5">
                          {item.activatedAt && item.isActive && (
                            <p>Diaktifkan: {formatDateTimeWib(item.activatedAt, { withSeconds: false })} WIB</p>
                          )}
                          {item.startAt && (
                            <p>Mulai jadwal: {formatDateTimeWib(item.startAt, { withSeconds: false })} WIB</p>
                          )}
                          {item.endAt && (
                            <p>Berakhir: {formatDateTimeWib(item.endAt, { withSeconds: false })} WIB</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleActive(item)}
                            className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                              item.isActive
                                ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                                : 'border-emerald-200 bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            <i className={`fas ${item.isActive ? 'fa-pause' : 'fa-paper-plane'} mr-1`} />
                            {item.isActive ? 'Nonaktifkan' : 'Aktifkan & Kirim'}
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => startEditMessage(item)}
                            className="h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                          >
                            <i className="fas fa-edit mr-1" /> Edit
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => triggerPreviewFromItem(item)}
                            className="h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 text-cyan-800"
                          >
                            <i className="fas fa-eye mr-1" /> Preview
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteMessage(item)}
                            className="h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 ml-auto"
                          >
                            <i className="fas fa-trash-alt" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
