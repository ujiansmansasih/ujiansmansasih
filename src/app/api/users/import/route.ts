// src/app/api/users/import/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

type NormalizedRole = 'Admin' | 'Guru' | 'Siswa';

function normalizeGuruMapel(value: string | undefined) {
  const items = String(value || '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean)
    .map(v => v.split(':')[0]?.trim() || '')
    .filter(Boolean);
  return Array.from(new Set(items)).join(',');
}

function normalizeRole(value: unknown): NormalizedRole | null {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  if (['admin'].includes(raw)) return 'Admin';
  if (['guru', 'teacher', 'pengajar'].includes(raw)) return 'Guru';
  if (['siswa', 'student', 'murid'].includes(raw)) return 'Siswa';
  return null;
}

function takeFirstValue(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    if (key in row) return row[key];
  }
  return '';
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { adminID, token, users } = body;

    const admin = await verifySessionUser(adminID, token, {
      requiredRole: 'Admin',
    });
    if (!admin) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    const rows = Array.isArray(users) ? users : [];

    for (let index = 0; index < rows.length; index++) {
      const source = (rows[index] || {}) as Record<string, unknown>;
      const userId = String(takeFirstValue(source, ['user_id', 'userid', 'id_user', 'id'])).trim();
      const nama = String(takeFirstValue(source, ['nama', 'name'])).trim();
      const role = normalizeRole(takeFirstValue(source, ['role', 'jabatan']));
      const kelasRaw = String(takeFirstValue(source, ['kelas', 'mapel']) || '').trim();
      const nipVal = String(takeFirstValue(source, ['nip']) || '').trim();
      const nisVal = String(takeFirstValue(source, ['nis']) || '').trim();
      const passwordRaw = String(takeFirstValue(source, ['password', 'pass']) || '').trim();
      const rowLabel = `Baris ${index + 2}`; // +2 karena header di baris pertama

      if (!userId || !nama) {
        errors.push(`${rowLabel}: User ID / Nama wajib diisi.`);
        skipped++;
        continue;
      }
      if (!role) {
        errors.push(`${rowLabel}: Role tidak valid untuk user ${userId}. Gunakan Admin/Guru/Siswa.`);
        skipped++;
        continue;
      }

      // NIP/NIS otomatis jadi password jika password kosong.
      const autoPassword = role === 'Guru' ? nipVal : role === 'Siswa' ? nisVal : '';
      const finalPassword = String(passwordRaw || autoPassword).trim();
      if (!finalPassword) {
        errors.push(`${rowLabel}: Password kosong untuk user ${userId}. Isi password atau NIP/NIS.`);
        skipped++;
        continue;
      }

      const normalizedKelas = role === 'Guru'
        ? (normalizeGuruMapel(kelasRaw) || '-')
        : (kelasRaw || '-');

      const { error } = await supabaseAdmin.from('users').insert({
        user_id:    userId,
        nama,
        password:   finalPassword,
        role,
        kelas:      normalizedKelas,
        nip:        nipVal,
        nis:        nisVal,
        is_active:  true,
      }).select();

      if (error) {
        if (error.code === '23505') {
          skipped++;
          errors.push(`${rowLabel}: ID duplikat dilewati (${userId}).`);
        } else {
          errors.push(`${rowLabel}: Gagal import ${userId} - ${error.message}`);
          skipped++;
        }
      } else {
        imported++;
      }
    }

    return NextResponse.json({ success: true, imported, skipped, errors });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) });
  }
}
