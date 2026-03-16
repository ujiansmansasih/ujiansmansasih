// src/app/api/config/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// GET: Ambil semua config + master data
export async function GET() {
  const { data: cfgRows } = await supabaseAdmin.from('config').select('key, value');
  
  // Gunakan maybeSingle agar tidak error kalau kosong
  const { data: masterRow } = await supabaseAdmin
    .from('master_data')
    .select('*')
    .limit(1)
    .maybeSingle();

  const config: Record<string, string> = {};
  (cfgRows || []).forEach(r => { config[r.key] = r.value; });

  return NextResponse.json({
    config,
    listKelas: masterRow?.list_kelas || [],
    listMapel: masterRow?.list_mapel || [],
  });
}

// PUT: Update config (Admin only)
export async function PUT(request: NextRequest) {
  try {
    const { adminID, token, updates, listKelas, listMapel } = await request.json();

    // Verifikasi admin
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('role, session_token')
      .eq('user_id', adminID)
      .single();

    if (!user || user.session_token !== token || user.role !== 'Admin') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    // Update config keys
    if (updates) {
      for (const [key, value] of Object.entries(updates)) {
        await supabaseAdmin
          .from('config')
          .upsert({ key, value: String(value) }, { onConflict: 'key' });
      }
    }

    // Update master data — SELALU update baris yang ada, jangan insert baru
    if (listKelas !== undefined || listMapel !== undefined) {
      
      // Cek apakah sudah ada data
      const { data: existing } = await supabaseAdmin
        .from('master_data')
        .select('id')
        .limit(1)
        .maybeSingle();

      if (existing) {
        // UPDATE baris yang sudah ada
        const upd: Record<string, unknown> = {};
        if (listKelas !== undefined) upd.list_kelas = listKelas;
        if (listMapel !== undefined) upd.list_mapel = listMapel;
        
        await supabaseAdmin
          .from('master_data')
          .update(upd)
          .eq('id', existing.id);
      } else {
        // INSERT hanya kalau belum ada sama sekali
        await supabaseAdmin.from('master_data').insert({
          list_kelas: listKelas || [],
          list_mapel: listMapel || [],
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) });
  }
}