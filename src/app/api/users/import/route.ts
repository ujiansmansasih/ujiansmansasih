// src/app/api/users/import/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

function normalizeGuruMapel(value: string | undefined) {
  const items = String(value || '')
    .split(',')
    .map(v => v.trim())
    .filter(Boolean)
    .map(v => v.split(':')[0]?.trim() || '')
    .filter(Boolean);
  return Array.from(new Set(items)).join(',');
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

    for (const u of users) {
      const autoPass = String(u.nip || u.nis || '').trim();
      if (!u.user_id || !u.nama || !u.role || (!u.password && !autoPass)) {
        errors.push(`Baris tidak lengkap: ${u.user_id || '?'}`);
        skipped++;
        continue;
      }
      // NIP/NIS otomatis jadi password jika password kosong
      const nipVal = String(u.nip || '').trim();
      const nisVal = String(u.nis || '').trim();
      const role   = String(u.role).trim();
      const autoPassword = role === 'Guru' ? nipVal : role === 'Siswa' ? nisVal : '';
      const finalPassword = String(u.password || autoPassword).trim();
      const normalizedKelas = role === 'Guru'
        ? (normalizeGuruMapel(String(u.kelas || '')) || '-')
        : (String(u.kelas || '-').trim() || '-');

      const { error } = await supabaseAdmin.from('users').insert({
        user_id:    String(u.user_id).trim(),
        nama:       String(u.nama).trim(),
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
          errors.push(`ID duplikat dilewati: ${u.user_id}`);
        } else {
          errors.push(`Gagal: ${u.user_id} — ${error.message}`);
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
