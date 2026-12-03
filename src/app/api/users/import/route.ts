// src/app/api/users/import/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateActiveStudentsCache } from '@/lib/monitor-cache';
import { hashPassword } from '@/lib/password';
import { isProtectedAccount, isSuperAdminAccount } from '@/lib/role-access';

type NormalizedRole = 'Super Admin' | 'Admin' | 'Guru' | 'Kepala Sekolah' | 'Siswa';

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

function normalizeRole(value: unknown): NormalizedRole | null {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  if (['super admin', 'superadmin', 'super_admin'].includes(raw)) return 'Super Admin';
  if (['admin'].includes(raw)) return 'Admin';
  if (['kepala sekolah', 'kepsek', 'headmaster', 'principal'].includes(raw)) return 'Kepala Sekolah';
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
        errors.push(`${rowLabel}: Role tidak valid untuk user ${userId}. Gunakan Super Admin/Admin/Kepala Sekolah/Guru/Siswa.`);
        skipped++;
        continue;
      }

      const importerIsSuper = isSuperAdminAccount(admin.role, admin.user_id);
      if (!importerIsSuper && isProtectedAccount(role, userId)) {
        errors.push(`${rowLabel}: Hanya Super Admin yang berhak mengimpor akun ${role} (${userId}).`);
        skipped++;
        continue;
      }

      // Selain admin/super admin, password otomatis jadi 'smansasih' jika kosong.
      const autoPassword = role !== 'Admin' && role !== 'Super Admin' ? 'smansasih' : '';
      const finalPassword = String(passwordRaw || autoPassword).trim();
      if (!finalPassword) {
        errors.push(`${rowLabel}: Password kosong untuk user ${userId}. Isi password atau NIP/NIS.`);
        skipped++;
        continue;
      }

      const storedPassword = role === 'Siswa' ? finalPassword : hashPassword(finalPassword);

      const normalizedKelas = role === 'Guru'
        ? (normalizeGuruAssignment(kelasRaw) || '-')
        : (kelasRaw || '-');

      if (role === 'Guru' && normalizedKelas === '-') {
        errors.push(`${rowLabel}: Assignment Guru wajib format Mapel:Kelas (contoh Matematika:X-A).`);
        skipped++;
        continue;
      }

      const { error } = await supabaseAdmin.from('users').insert({
        user_id:    userId,
        nama,
        password:   storedPassword,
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

    if (imported > 0) {
      invalidateActiveStudentsCache();
    }

    return NextResponse.json({ success: true, imported, skipped, errors });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) });
  }
}
