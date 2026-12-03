// src/lib/device-telemetry-store.ts
// Penyimpanan telemetri perangkat & lokasi seluruh pengguna:
// Fast-path tabel UNLOGGED `user_device_telemetry` (0 WAL Disk IO),
// dengan fallback otomatis ke tabel `logs` (`LOG-TELEMETRY-<user_id>`)
// agar tetap berfungsi langsung meski migrasi 015 belum dijalankan di Supabase.

import { supabaseAdmin } from './supabase';
import { fetchAllRows, isMissingRpcError } from './supabase-pagination';
import type { DeviceCategory, GeofenceStatus, LocationPermissionState } from './device-telemetry';

export interface StoredDeviceTelemetry {
  user_id: string;
  nama: string;
  role: string;
  kelas: string;
  device_category: DeviceCategory | string;
  device_brand: string;
  device_model: string;
  os_name: string;
  browser_name: string;
  is_exam_browser: boolean;
  is_standalone: boolean;
  ip_address: string;
  network_city: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_meters: number | null;
  distance_meters: number | null;
  is_mock_location: boolean;
  location_permission: LocationPermissionState | string;
  geofence_status: GeofenceStatus | string;
  address_text: string;
  current_path: string;
  exam_id: string;
  user_agent: string;
  updated_at: string;
}

const TELEMETRY_LOG_PREFIX = 'LOG-TELEMETRY-';
const TELEMETRY_DETAILS_PREFIX = 'DEVICE_TELEMETRY|';

const memoryTelemetryCache = new Map<string, StoredDeviceTelemetry>();
const writeThrottleByUser = new Map<string, { signature: string; at: number }>();
let tableMissingUntilMs = 0;

function isMissingTelemetryRelationError(err: unknown): boolean {
  if (isMissingRpcError(err)) return true;
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; message?: unknown };
  const code = String(rec.code || '').toUpperCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  const msg = String(rec.message || '').toLowerCase();
  return msg.includes('user_device_telemetry');
}

function buildTelemetrySignature(item: StoredDeviceTelemetry): string {
  const latCell = item.latitude !== null ? item.latitude.toFixed(3) : '-';
  const lngCell = item.longitude !== null ? item.longitude.toFixed(3) : '-';
  return [
    item.device_brand,
    item.device_model,
    item.os_name,
    item.browser_name,
    item.ip_address,
    latCell,
    lngCell,
    item.geofence_status,
    item.location_permission,
    item.is_mock_location ? '1' : '0',
    item.current_path,
    item.exam_id,
    item.address_text,
  ].join('|');
}

export async function saveUserDeviceTelemetry(
  item: StoredDeviceTelemetry,
  options: { force?: boolean } = {}
): Promise<void> {
  const uid = String(item.user_id || '').trim();
  if (!uid) return;

  memoryTelemetryCache.set(uid, item);
  if (memoryTelemetryCache.size > 1500) {
    memoryTelemetryCache.clear();
    memoryTelemetryCache.set(uid, item);
  }

  const now = Date.now();
  const sig = buildTelemetrySignature(item);
  const prev = writeThrottleByUser.get(uid);
  if (!options.force && prev && prev.signature === sig && now - prev.at < 45_000) {
    return;
  }
  if (writeThrottleByUser.size > 1500) writeThrottleByUser.clear();
  writeThrottleByUser.set(uid, { signature: sig, at: now });

  if (now >= tableMissingUntilMs) {
    const { error } = await supabaseAdmin.rpc('upsert_user_device_telemetry_v1', {
      p_user_id: uid,
      p_nama: item.nama,
      p_role: item.role,
      p_kelas: item.kelas,
      p_device_category: item.device_category,
      p_device_brand: item.device_brand,
      p_device_model: item.device_model,
      p_os_name: item.os_name,
      p_browser_name: item.browser_name,
      p_is_exam_browser: item.is_exam_browser,
      p_is_standalone: item.is_standalone,
      p_ip_address: item.ip_address,
      p_network_city: item.network_city,
      p_latitude: item.latitude,
      p_longitude: item.longitude,
      p_accuracy_meters: item.accuracy_meters,
      p_distance_meters: item.distance_meters,
      p_is_mock_location: item.is_mock_location,
      p_location_permission: item.location_permission,
      p_geofence_status: item.geofence_status,
      p_address_text: item.address_text,
      p_current_path: item.current_path,
      p_exam_id: item.exam_id,
      p_user_agent: item.user_agent,
    });

    if (!error) return;
    if (!isMissingTelemetryRelationError(error)) {
      console.warn('[device-telemetry] RPC error:', error);
      return;
    }
    tableMissingUntilMs = now + 120_000;
  }

  // Fallback ke tabel logs dengan upsert per user_id agar tidak menumpuk baris
  try {
    await supabaseAdmin.from('logs').upsert(
      {
        log_id: `${TELEMETRY_LOG_PREFIX}${uid}`,
        user_id: uid,
        exam_id: item.exam_id || 'GLOBAL',
        violation_count: 0,
        details: `${TELEMETRY_DETAILS_PREFIX}${JSON.stringify(item)}`,
        created_at: item.updated_at,
      },
      { onConflict: 'log_id' }
    );
  } catch {
    // Non-fatal
  }
}

export async function getUserDeviceTelemetryById(userId: string): Promise<StoredDeviceTelemetry | null> {
  const uid = String(userId || '').trim();
  if (!uid) return null;

  const mem = memoryTelemetryCache.get(uid);
  if (mem && Date.now() - Date.parse(mem.updated_at) < 30_000) {
    return mem;
  }

  if (Date.now() >= tableMissingUntilMs) {
    const { data, error } = await supabaseAdmin
      .from('user_device_telemetry')
      .select('*')
      .eq('user_id', uid)
      .maybeSingle();
    if (!error) {
      return (data as StoredDeviceTelemetry | null) ?? null;
    }
    if (isMissingTelemetryRelationError(error)) {
      tableMissingUntilMs = Date.now() + 120_000;
    }
  }

  const { data: logRow } = await supabaseAdmin
    .from('logs')
    .select('details')
    .eq('log_id', `${TELEMETRY_LOG_PREFIX}${uid}`)
    .maybeSingle();

  const raw = String(logRow?.details || '');
  if (raw.startsWith(TELEMETRY_DETAILS_PREFIX)) {
    try {
      return JSON.parse(raw.slice(TELEMETRY_DETAILS_PREFIX.length)) as StoredDeviceTelemetry;
    } catch {
      return null;
    }
  }
  return mem ?? null;
}

export async function listAllDeviceTelemetry(maxAgeHours = 24): Promise<{
  mode: 'table' | 'fallback';
  rows: StoredDeviceTelemetry[];
}> {
  const cutoffIso = new Date(Date.now() - maxAgeHours * 3600 * 1000).toISOString();

  if (Date.now() >= tableMissingUntilMs) {
    const res = await fetchAllRows<StoredDeviceTelemetry>((from, to) =>
      supabaseAdmin
        .from('user_device_telemetry')
        .select('*')
        .gte('updated_at', cutoffIso)
        .order('updated_at', { ascending: false })
        .range(from, to)
    );
    if (!res.error) {
      return { mode: 'table', rows: res.data || [] };
    }
    if (isMissingTelemetryRelationError(res.error)) {
      tableMissingUntilMs = Date.now() + 120_000;
    }
  }

  const fallbackRes = await fetchAllRows<{
    log_id: string;
    details: string;
    created_at: string;
  }>((from, to) =>
    supabaseAdmin
      .from('logs')
      .select('log_id, details, created_at')
      .like('log_id', `${TELEMETRY_LOG_PREFIX}%`)
      .gte('created_at', cutoffIso)
      .order('created_at', { ascending: false })
      .range(from, to)
  );

  const byUser = new Map<string, StoredDeviceTelemetry>();
  for (const row of fallbackRes.data || []) {
    const raw = String(row.details || '');
    if (!raw.startsWith(TELEMETRY_DETAILS_PREFIX)) continue;
    try {
      const parsed = JSON.parse(raw.slice(TELEMETRY_DETAILS_PREFIX.length)) as StoredDeviceTelemetry;
      if (parsed?.user_id) {
        byUser.set(parsed.user_id, parsed);
      }
    } catch {
      // Abaikan baris rusak
    }
  }

  for (const [uid, mem] of memoryTelemetryCache.entries()) {
    const existing = byUser.get(uid);
    if (!existing || Date.parse(mem.updated_at) > Date.parse(existing.updated_at)) {
      byUser.set(uid, mem);
    }
  }

  const rows = Array.from(byUser.values()).sort(
    (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)
  );
  return { mode: 'fallback', rows };
}
