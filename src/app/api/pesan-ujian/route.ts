import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { v4 as uuidv4 } from 'uuid';
import { supabaseAdmin } from '@/lib/supabase';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { isKepalaSekolahRole, isSuperAdminAccount } from '@/lib/role-access';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { formatClassCsvDisplay, formatGuruAssignmentDisplay } from '@/lib/class-utils';
import { invalidateConfigCache } from '@/lib/exam-config-cache';
import {
  clampDurationSeconds,
  KEPSEK_MESSAGES_CONFIG_KEY,
  MAX_KEPSEK_MESSAGES,
  MAX_KEPSEK_MESSAGE_LENGTH,
  MAX_KEPSEK_TITLE_LENGTH,
  normalizeOptionalIso,
  normalizePhotoMode,
  normalizeTargetType,
  normalizeTargetUserIds,
  parseKepsekMessagesConfig,
  serializeKepsekMessagesConfig,
  type KepsekMessageItem,
  type KepsekMessagesConfig,
} from '@/lib/kepsek-message';

type RecipientUserRow = {
  user_id: string;
  nama: string;
  role: string;
  kelas: string | null;
  is_active: boolean | null;
};

async function authorizeKepsekOrSuperAdmin(userID: string, token: string) {
  if (!userID || !token) return null;
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  if (!user) return null;
  if (!isKepalaSekolahRole(user.role) && !isSuperAdminAccount(user.role, user.user_id)) {
    return null;
  }
  return user;
}

async function loadStoredConfig(): Promise<KepsekMessagesConfig> {
  const { data } = await supabaseAdmin
    .from('config')
    .select('value')
    .eq('key', KEPSEK_MESSAGES_CONFIG_KEY)
    .maybeSingle();
  return parseKepsekMessagesConfig(String(data?.value || ''));
}

async function saveStoredConfig(config: KepsekMessagesConfig) {
  const serialized = serializeKepsekMessagesConfig(config);
  const { error } = await supabaseAdmin
    .from('config')
    .upsert({ key: KEPSEK_MESSAGES_CONFIG_KEY, value: serialized }, { onConflict: 'key' });
  if (error) {
    throw new Error(error.message);
  }
  invalidateConfigCache();
  try {
    revalidatePath('/');
  } catch {
    // Abaikan jika dipanggil di luar konteks request Next.js
  }
  return parseKepsekMessagesConfig(serialized);
}

export async function GET(request: NextRequest) {
  try {
    const { userID, token } = extractRequestCredentials(request);
    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter sesi tidak lengkap.' }, { status: 401 });
    }

    const actor = await authorizeKepsekOrSuperAdmin(userID, token);
    if (!actor) {
      return NextResponse.json(
        { success: false, message: 'Akses ditolak. Khusus Kepala Sekolah atau Super Admin.' },
        { status: 403 }
      );
    }

    const [config, usersResult] = await Promise.all([
      loadStoredConfig(),
      fetchAllRows<RecipientUserRow>(async (from, to) => {
        const res = await supabaseAdmin
          .from('users')
          .select('user_id, nama, role, kelas, is_active')
          .in('role', ['Guru', 'Siswa', 'Kepala Sekolah'])
          .eq('is_active', true)
          .order('nama', { ascending: true })
          .range(from, to);
        return { data: (res.data || []) as RecipientUserRow[], error: res.error };
      }),
    ]);

    if (usersResult.error) {
      return NextResponse.json(
        { success: false, message: 'Gagal memuat daftar penerima.' },
        { status: 500 }
      );
    }

    const rows = usersResult.data || [];
    const kepsekUser =
      rows.find((r) => r.role === 'Kepala Sekolah' && r.user_id === actor.user_id) ||
      rows.find((r) => r.role === 'Kepala Sekolah');

    const gurus = rows
      .filter((r) => r.role === 'Guru')
      .map((r) => ({
        user_id: r.user_id,
        nama: r.nama,
        kelas: formatGuruAssignmentDisplay(r.kelas) || '-',
      }))
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { sensitivity: 'base' }));

    const siswas = rows
      .filter((r) => r.role === 'Siswa')
      .map((r) => ({
        user_id: r.user_id,
        nama: r.nama,
        kelas: formatClassCsvDisplay(r.kelas, ', ') || '-',
      }))
      .sort((a, b) => {
        const clsCmp = a.kelas.localeCompare(b.kelas, 'id', { numeric: true, sensitivity: 'base' });
        if (clsCmp !== 0) return clsCmp;
        return a.nama.localeCompare(b.nama, 'id', { sensitivity: 'base' });
      });

    return NextResponse.json(
      {
        success: true,
        config,
        defaultSenderName: kepsekUser?.nama || config.senderName || 'Kepala Sekolah',
        recipients: {
          gurus,
          siswas,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const { userID, token } = extractRequestCredentials(request, body);
    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' }, { status: 401 });
    }

    const actor = await authorizeKepsekOrSuperAdmin(userID, token);
    if (!actor) {
      return NextResponse.json(
        { success: false, message: 'Akses ditolak. Khusus Kepala Sekolah atau Super Admin.' },
        { status: 403 }
      );
    }

    const action = String(body.action || 'save_message').trim();
    const current = await loadStoredConfig();

    if (action === 'update_profile') {
      const senderName = String(body.senderName ?? current.senderName).trim().slice(0, 100);
      const senderTitle = String(body.senderTitle ?? current.senderTitle).trim().slice(0, 80) || 'Kepala Sekolah';
      const photoMode = normalizePhotoMode(body.photoMode ?? current.photoMode, current.photoUrl);
      if (photoMode === 'real' && !current.photoUrl) {
        return NextResponse.json(
          { success: false, message: 'Unggah foto riil terlebih dahulu sebelum memilih mode Foto Riil.' },
          { status: 400 }
        );
      }
      const saved = await saveStoredConfig({
        ...current,
        photoMode,
        senderName,
        senderTitle,
      });
      return NextResponse.json({ success: true, config: saved });
    }

    if (action === 'toggle_active') {
      const targetId = String(body.id || '').trim();
      const nextActive = Boolean(body.isActive);
      if (!targetId) {
        return NextResponse.json({ success: false, message: 'ID pesan wajib diisi.' }, { status: 400 });
      }
      const existingIdx = current.messages.findIndex((m) => m.id === targetId);
      if (existingIdx === -1) {
        return NextResponse.json({ success: false, message: 'Pesan tidak ditemukan.' }, { status: 404 });
      }

      const nowIso = new Date().toISOString();
      const targetMsg = current.messages[existingIdx];
      const updatedMsg: KepsekMessageItem = {
        ...targetMsg,
        isActive: nextActive,
        activatedAt: nextActive ? nowIso : targetMsg.activatedAt,
        updatedAt: nowIso,
      };
      const nextMessages = [...current.messages];
      nextMessages[existingIdx] = updatedMsg;

      const saved = await saveStoredConfig({ ...current, messages: nextMessages });
      return NextResponse.json({ success: true, config: saved, messageItem: updatedMsg });
    }

    // action === 'save_message'
    const messageId = String(body.id || '').trim();
    const title = String(body.title || '').trim().slice(0, MAX_KEPSEK_TITLE_LENGTH) || 'Pesan Kepala Sekolah';
    const message = String(body.message || '').trim().slice(0, MAX_KEPSEK_MESSAGE_LENGTH);
    if (!message) {
      return NextResponse.json({ success: false, message: 'Isi pesan wajib diisi.' }, { status: 400 });
    }

    const targetType = normalizeTargetType(body.targetType);
    const targetUserIds =
      targetType === 'specific_guru' || targetType === 'specific_siswa'
        ? normalizeTargetUserIds(body.targetUserIds)
        : [];

    if (
      (targetType === 'specific_guru' || targetType === 'specific_siswa') &&
      targetUserIds.length === 0
    ) {
      return NextResponse.json(
        {
          success: false,
          message:
            targetType === 'specific_guru'
              ? 'Pilih minimal 1 guru penerima pesan.'
              : 'Pilih minimal 1 siswa penerima pesan.',
        },
        { status: 400 }
      );
    }

    const startAt = normalizeOptionalIso(body.startAt);
    const endAt = normalizeOptionalIso(body.endAt);
    if (startAt && endAt && new Date(endAt).getTime() <= new Date(startAt).getTime()) {
      return NextResponse.json(
        { success: false, message: 'Waktu berakhir harus lebih lambat daripada waktu mulai aktif.' },
        { status: 400 }
      );
    }

    const durationSeconds = clampDurationSeconds(body.durationSeconds);
    const isActive = Boolean(body.isActive);
    const senderName = String(body.senderName ?? current.senderName).trim().slice(0, 100);
    const senderTitle = String(body.senderTitle ?? current.senderTitle).trim().slice(0, 80) || 'Kepala Sekolah';
    const nowIso = new Date().toISOString();

    const existingIdx = messageId
      ? current.messages.findIndex((m) => m.id === messageId)
      : -1;

    let savedItem: KepsekMessageItem;
    let nextMessages: KepsekMessageItem[];

    if (existingIdx >= 0) {
      const prev = current.messages[existingIdx];
      savedItem = {
        ...prev,
        title,
        message,
        targetType,
        targetUserIds,
        durationSeconds,
        isActive,
        activatedAt: isActive ? nowIso : prev.activatedAt,
        startAt,
        endAt,
        updatedAt: nowIso,
        senderName: senderName || prev.senderName,
        senderTitle: senderTitle || prev.senderTitle,
      };
      nextMessages = [
        savedItem,
        ...current.messages.filter((_, idx) => idx !== existingIdx),
      ].slice(0, MAX_KEPSEK_MESSAGES);
    } else {
      savedItem = {
        id: uuidv4(),
        title,
        message,
        targetType,
        targetUserIds,
        durationSeconds,
        isActive,
        activatedAt: isActive ? nowIso : null,
        startAt,
        endAt,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.user_id,
        senderName,
        senderTitle,
      };
      nextMessages = [savedItem, ...current.messages].slice(0, MAX_KEPSEK_MESSAGES);
    }

    const saved = await saveStoredConfig({
      ...current,
      senderName: senderName || current.senderName,
      senderTitle: senderTitle || current.senderTitle,
      messages: nextMessages,
    });

    return NextResponse.json({
      success: true,
      config: saved,
      messageItem: savedItem,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    let body: Record<string, unknown> | null = null;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }
    const { userID, token } = extractRequestCredentials(request, body);
    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' }, { status: 401 });
    }

    const actor = await authorizeKepsekOrSuperAdmin(userID, token);
    if (!actor) {
      return NextResponse.json(
        { success: false, message: 'Akses ditolak. Khusus Kepala Sekolah atau Super Admin.' },
        { status: 403 }
      );
    }

    const url = new URL(request.url);
    const id = String(body?.id ?? url.searchParams.get('id') ?? '').trim();
    if (!id) {
      return NextResponse.json({ success: false, message: 'ID pesan tidak ditemukan.' }, { status: 400 });
    }

    const current = await loadStoredConfig();
    const nextMessages = current.messages.filter((m) => m.id !== id);
    const saved = await saveStoredConfig({
      ...current,
      messages: nextMessages,
    });

    return NextResponse.json({ success: true, config: saved });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}
