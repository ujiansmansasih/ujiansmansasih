// src/app/api/config/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateConfigCache } from '@/lib/exam-config-cache';

const CONFIG_QUERY_TIMEOUT_MS = 2500;

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr.map(v => v.trim()).filter(Boolean)));
  if (Array.isArray(raw)) return uniq(raw.map(v => String(v || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map(v => String(v || '')));
    } catch {
      // fallback split
    }
    return uniq(text.split(','));
  }
  return [];
}

function buildMasterConsensus(
  rows: Array<{ list_kelas: unknown; list_mapel: unknown }>
): { listKelas: string[]; listMapel: string[] } {
  if (rows.length === 0) return { listKelas: [], listMapel: [] };

  if (rows.length === 1) {
    return {
      listKelas: normalizeStringList(rows[0].list_kelas),
      listMapel: normalizeStringList(rows[0].list_mapel),
    };
  }

  // Jika ada row ganda, ambil nilai berdasarkan majority vote untuk menghindari item usang.
  const kelasCount = new Map<string, number>();
  const mapelCount = new Map<string, number>();

  for (const row of rows) {
    const kelas = new Set(normalizeStringList(row.list_kelas));
    const mapel = new Set(normalizeStringList(row.list_mapel));
    for (const item of kelas) kelasCount.set(item, (kelasCount.get(item) || 0) + 1);
    for (const item of mapel) mapelCount.set(item, (mapelCount.get(item) || 0) + 1);
  }

  const threshold = Math.floor(rows.length / 2) + 1;
  const listKelas = Array.from(kelasCount.entries()).filter(([, c]) => c >= threshold).map(([k]) => k);
  const listMapel = Array.from(mapelCount.entries()).filter(([, c]) => c >= threshold).map(([m]) => m);

  return { listKelas, listMapel };
}

function pickString(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw).trim();
  return '';
}

function resolveCredential(input: Record<string, unknown>, candidates: string[]): string {
  for (const key of candidates) {
    const value = pickString(input[key]);
    if (value) return value;
  }
  return '';
}

// GET: Ambil semua config + master data
export async function GET() {
  const withTimeout = <T>(promise: Promise<T>, fallback: T, timeoutMs = CONFIG_QUERY_TIMEOUT_MS) => (
    Promise.race<T>([
      promise,
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), timeoutMs)),
    ])
  );

  const configRowsPromise = withTimeout(
    (async () => {
      try {
        const { data, error } = await supabaseAdmin.from('config').select('key, value');
        if (error) return [] as Array<{ key: string; value: string }>;
        return (data || []) as Array<{ key: string; value: string }>;
      } catch {
        return [] as Array<{ key: string; value: string }>;
      }
    })(),
    [] as Array<{ key: string; value: string }>
  );

  const masterRowsPromise = withTimeout(
    (async () => {
      try {
        const { data, error } = await supabaseAdmin
          .from('master_data')
          .select('list_kelas, list_mapel');
        if (error) return [] as Array<{ list_kelas: unknown; list_mapel: unknown }>;
        return (data || []) as Array<{ list_kelas: unknown; list_mapel: unknown }>;
      } catch {
        return [] as Array<{ list_kelas: unknown; list_mapel: unknown }>;
      }
    })(),
    [] as Array<{ list_kelas: unknown; list_mapel: unknown }>
  );

  const [cfgRows, masterRows] = await Promise.all([configRowsPromise, masterRowsPromise]);

  const config: Record<string, string> = {};
  (cfgRows || []).forEach(r => { config[r.key] = r.value; });
  const consensus = buildMasterConsensus(masterRows || []);

  return NextResponse.json({
    config,
    listKelas: consensus.listKelas,
    listMapel: consensus.listMapel,
  });
}

// PUT: Update config (Admin only)
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const adminID = resolveCredential(body, ['adminID', 'userID', 'userId', 'user_id']);
    const token = resolveCredential(body, ['token', 'session_token', 'sessionToken']);
    const updates = body.updates;
    const listKelas = body.listKelas;
    const listMapel = body.listMapel;

    if (!adminID || !token) {
      return NextResponse.json(
        { success: false, message: 'Sesi tidak valid. Silakan login ulang.' },
        { status: 401 }
      );
    }

    // Verifikasi admin
    const user = await verifySessionUser(adminID, token, {
      requiredRole: 'Admin',
      requireActive: true,
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    // Hanya Admin Utama (smansasihsmart) yang dapat mengubah konfigurasi sistem
    if (adminID.trim().toLowerCase() !== 'smansasihsmart') {
      return NextResponse.json({
        success: false,
        message: 'Akses ditolak. Hanya Admin Utama (smansasihsmart) yang berhak mengubah Pengaturan Sistem.',
      }, { status: 403 });
    }
    if (updates && typeof updates === 'object' && !Array.isArray(updates)) {
      const rows = Object.entries(updates as Record<string, unknown>).map(([key, value]) => ({
        key,
        value: String(value),
      }));
      if (rows.length > 0) {
        await supabaseAdmin.from('config').upsert(rows, { onConflict: 'key' });
      }
      invalidateConfigCache();
    }

    // Update master data - SELALU update baris yang ada, jangan insert baru
    if (listKelas !== undefined || listMapel !== undefined) {
      const { data: existingRows } = await supabaseAdmin
        .from('master_data')
        .select('id')
        .order('id', { ascending: true });

      const ids = (existingRows || []).map(r => String(r.id)).filter(Boolean);
      const normalizedKelas = listKelas !== undefined ? normalizeStringList(listKelas) : undefined;
      const normalizedMapel = listMapel !== undefined ? normalizeStringList(listMapel) : undefined;

      if (ids.length === 0) {
        await supabaseAdmin.from('master_data').insert({
          list_kelas: normalizedKelas || [],
          list_mapel: normalizedMapel || [],
        });
      } else {
        const keepId = ids[0];
        const upd: Record<string, unknown> = {};
        if (normalizedKelas !== undefined) upd.list_kelas = normalizedKelas;
        if (normalizedMapel !== undefined) upd.list_mapel = normalizedMapel;

        await supabaseAdmin
          .from('master_data')
          .update(upd)
          .eq('id', keepId);

        const duplicateIds = ids.filter(id => id !== keepId);
        if (duplicateIds.length > 0) {
          await supabaseAdmin
            .from('master_data')
            .delete()
            .in('id', duplicateIds);
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) });
  }
}
