// src/app/api/config/route.ts
// Konfigurasi aplikasi + Master Data (kelas & mapel)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// GET: Ambil semua config + master data
export async function GET() {
  const { data: cfgRows } = await supabaseAdmin.from('config').select('key, value');
  const { data: masterRow } = await supabaseAdmin.from('master_data').select('*').limit(1).maybeSingle();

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

    // Update master data
    if (listKelas || listMapel) {
      const { data: existing } = await supabaseAdmin.from('master_data').select('id').limit(1).single();
      if (existing) {
        const upd: Record<string, unknown> = {};
        if (listKelas) upd.list_kelas = listKelas;
        if (listMapel) upd.list_mapel = listMapel;
        await supabaseAdmin.from('master_data').update(upd).eq('id', existing.id);
      } else {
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
