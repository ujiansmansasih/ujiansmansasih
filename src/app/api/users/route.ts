// src/app/api/users/route.ts
// CRUD manajemen user (Admin only)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { invalidateActiveStudentsCache } from '@/lib/monitor-cache';
import { formatClassCsvDisplay, formatGuruAssignmentDisplay } from '@/lib/class-utils';

const ROLE_PRIORITY: Record<string, number> = {
  Admin: 0,
  'Kepala Sekolah': 1,
  Guru: 2,
  Siswa: 3,
};

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    requiredRole: 'Admin',
  });
  return Boolean(user);
}

async function verifyAdminOrKepalaSekolah(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

function normalizeGuruAssignment(value: string | undefined) {
  const entries = String(value || '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean)
    .map((token) => {
      const [subjectPart, ...kelasParts] = token.split(':');
      const subject = String(subjectPart || '').trim();
      const kelas = kelasParts.join(':').trim();
      if (!subject || !kelas) return '';
      return kelas ? `${subject}:${kelas}` : subject;
    })
    .filter(Boolean);
  const deduped = Array.from(new Map(entries.map(item => [item.toLowerCase(), item])).values());
  return deduped.join(',');
}

function normalizeKelasByRole(role: string, kelas: string | undefined) {
  if (role === 'Guru') {
    return normalizeGuruAssignment(kelas) || '-';
  }
  return String(kelas || '-').trim() || '-';
}

function sortUsersDefaultOrder<T extends { role?: string; nama?: string; user_id?: string; kelas?: string }>(rows: T[]) {
  const norm = (v: unknown) => String(v || '').trim();
  return [...rows].sort((a, b) => {
    const roleA = norm(a.role);
    const roleB = norm(b.role);
    const priorityA = ROLE_PRIORITY[roleA] ?? 99;
    const priorityB = ROLE_PRIORITY[roleB] ?? 99;
    if (priorityA !== priorityB) return priorityA - priorityB;

    const namaCmp = norm(a.nama).localeCompare(norm(b.nama), 'id', { sensitivity: 'base' });
    if (namaCmp !== 0) return namaCmp;

    const userIdCmp = norm(a.user_id).localeCompare(norm(b.user_id), 'id', { sensitivity: 'base' });
    if (userIdCmp !== 0) return userIdCmp;

    return norm(a.kelas).localeCompare(norm(b.kelas), 'id', { sensitivity: 'base' });
  });
}

// GET: Daftar semua user
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!userID || !token) return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });

  const allowed = await verifyAdminOrKepalaSekolah(userID, token);
  if (!allowed) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });

  const { data, error } = await fetchAllRows<{
    user_id: string;
    nama: string;
    password: string;
    role: string;
    kelas: string;
    nip: string | null;
    nis: string | null;
    is_active: boolean | null;
    created_at: string;
  }>((from, to) =>
    supabaseAdmin
      .from('users')
      .select('user_id, nama, password, role, kelas, nip, nis, is_active, created_at')
      .order('nama', { ascending: true })
      .order('user_id', { ascending: true })
      .range(from, to)
  );

  if (error) return NextResponse.json({ error: 'Gagal memuat data.' }, { status: 500 });
  const formatted = (data || []).map((row) => ({
    ...row,
    kelas:
      row.role === 'Guru'
        ? formatGuruAssignmentDisplay(row.kelas)
        : formatClassCsvDisplay(row.kelas, String(row.kelas || '').includes(', ') ? ', ' : ','),
  }));
  return NextResponse.json(sortUsersDefaultOrder(formatted));
}

// POST: Tambah user baru
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { adminID, token, userId, newUserId, nama, password, role, kelas, nip, nis, isActive } = body;

    const isAdmin = await verifyAdmin(adminID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    if (role === 'Guru' && !normalizeGuruAssignment(kelas)) {
      return NextResponse.json({ success: false, message: 'Assignment Guru wajib format Mapel:Kelas dan minimal 1 data.' });
    }

    const isSuperAdmin = String(adminID || '').trim().toLowerCase() === 'smansasihsmart';
    if (!isSuperAdmin && (role === 'Kepala Sekolah' || userId.trim().toLowerCase() === 'smansasihsmart')) {
      return NextResponse.json({
        success: false,
        message: 'Hanya Admin Utama (smansasihsmart) yang berhak membuat akun Kepala Sekolah atau Admin Utama.',
      });
    }

    // Cek duplikasi ID
    const { data: existing } = await supabaseAdmin
      .from('users')
      .select('user_id')
      .eq('user_id', userId)
      .single();

    if (existing) return NextResponse.json({ success: false, message: 'User ID sudah digunakan.' });

    const { error } = await supabaseAdmin.from('users').insert({
      user_id: userId,
      nama,
      password,
      role,
      kelas: normalizeKelasByRole(role, kelas),
      nip: nip || '',
      nis: nis || '',
      is_active: isActive !== false,
    });

    if (error) throw error;
    invalidateActiveStudentsCache();
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal menambah user: ' + String(err) });
  }
}

// PUT: Update user
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { adminID, token, userId, newUserId, nama, password, role, kelas, nip, nis, isActive } = body;

    const isAdmin = await verifyAdmin(adminID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    if (String(role || '') === 'Guru' && !normalizeGuruAssignment(kelas)) {
      return NextResponse.json({ success: false, message: 'Assignment Guru wajib format Mapel:Kelas dan minimal 1 data.' });
    }

    const isSuperAdmin = String(adminID || '').trim().toLowerCase() === 'smansasihsmart';

    // Cek target user yang mau diedit
    const { data: targetUser } = await supabaseAdmin
      .from('users')
      .select('user_id, role')
      .eq('user_id', userId)
      .single();

    if (targetUser) {
      const isTargetProtected =
        targetUser.user_id.toLowerCase() === 'smansasihsmart' ||
        targetUser.role === 'Kepala Sekolah';

      if (isTargetProtected && !isSuperAdmin) {
        return NextResponse.json({
          success: false,
          message: 'Hanya Admin Utama (smansasihsmart) yang berhak mengedit akun Admin Utama atau Kepala Sekolah.',
        });
      }
    }

    if (!isSuperAdmin && (role === 'Kepala Sekolah' || (newUserId && newUserId.toLowerCase() === 'smansasihsmart'))) {
      return NextResponse.json({
        success: false,
        message: 'Hanya Admin Utama (smansasihsmart) yang berhak mengatur akun Kepala Sekolah.',
      });
    }

    const updates: Record<string, unknown> = {};
    if (typeof nama === 'string') updates.nama = nama;
    if (typeof role === 'string') updates.role = role;
    if (typeof role === 'string' || typeof kelas === 'string') {
      updates.kelas = normalizeKelasByRole(String(role || ''), kelas);
    }
    if (nip !== undefined) updates.nip = String(nip || '');
    if (nis !== undefined) updates.nis = String(nis || '');
    if (isActive !== undefined) updates.is_active = isActive !== false;
    if (password) updates.password = password;

    // Jika user_id diubah, cascade update ke semua tabel terkait dahulu
    if (newUserId && newUserId !== userId) {
      // 1. Update tabel responses
      await supabaseAdmin.from('responses').update({ user_id: newUserId }).eq('user_id', userId);
      // 2. Update tabel supervisi_ujian (sebagai assessor)
      await supabaseAdmin.from('supervisi_ujian').update({ assessor_user_id: newUserId }).eq('assessor_user_id', userId);
      // 3. Update tabel supervisi_ujian (sebagai teacher/guru yang disupervisi)
      await supabaseAdmin.from('supervisi_ujian').update({ teacher_user_id: newUserId }).eq('teacher_user_id', userId);
      // 4. Tandai user_id baru untuk di-update di tabel users (terakhir)
      updates.user_id = newUserId;
    }

    const { error } = await supabaseAdmin.from('users').update(updates).eq('user_id', userId);
    if (error) {
      const msg = (error as { message?: string })?.message || JSON.stringify(error);
      throw new Error(msg);
    }
    invalidateActiveStudentsCache();
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal update user: ' + (err instanceof Error ? err.message : String(err)) });
  }
}

// DELETE: Hapus user
export async function DELETE(request: NextRequest) {
  try {
    const { adminID, token, userId, userIds } = await request.json();

    const isAdmin = await verifyAdmin(adminID, token);
    if (!isAdmin) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    const normalizedSingle = typeof userId === 'string' ? userId.trim() : '';
    const normalizedMany = Array.isArray(userIds)
      ? userIds.map(v => String(v || '').trim()).filter(Boolean)
      : [];
    const ids = Array.from(new Set([normalizedSingle, ...normalizedMany].filter(Boolean)));

    if (ids.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih user yang akan dihapus.' });
    }

    const deletableIds = ids.filter(id => id !== adminID);
    const skippedSelf = ids.length - deletableIds.length;
    if (deletableIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Tidak bisa menghapus akun sendiri.' });
    }

    const isSuperAdmin = String(adminID || '').trim().toLowerCase() === 'smansasihsmart';

    if (!isSuperAdmin) {
      const { data: protectedUsers } = await supabaseAdmin
        .from('users')
        .select('user_id, role')
        .in('user_id', deletableIds);

      const hasProtected = (protectedUsers || []).some(
        u => u.user_id.toLowerCase() === 'smansasihsmart' || u.role === 'Kepala Sekolah'
      );

      if (hasProtected) {
        return NextResponse.json({
          success: false,
          message: 'Hanya Admin Utama (smansasihsmart) yang berhak menghapus akun Admin Utama atau Kepala Sekolah.',
        });
      }
    }

    const { error } = await supabaseAdmin
      .from('users')
      .delete()
      .in('user_id', deletableIds);
    if (error) throw error;

    invalidateActiveStudentsCache();

    return NextResponse.json({
      success: true,
      deletedCount: deletableIds.length,
      skippedSelf,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal hapus user: ' + String(err) });
  }
}
