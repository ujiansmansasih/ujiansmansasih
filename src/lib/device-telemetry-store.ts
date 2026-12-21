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

  // Pertahankan koordinat GPS valid terakhir jika request saat ini tidak membawa GPS (kecuali ditolak/fake)
  const prevMem = memoryTelemetryCache.get(uid);
  const keepPrevGps =
    item.latitude === null &&
    item.longitude === null &&
    item.location_permission !== 'denied' &&
    !item.is_mock_location &&
    prevMem &&
    prevMem.latitude !== null &&
    prevMem.longitude !== null;

  const mergedItem: StoredDeviceTelemetry = keepPrevGps
    ? {
        ...item,
        latitude: prevMem.latitude,
        longitude: prevMem.longitude,
        accuracy_meters: prevMem.accuracy_meters,
        distance_meters: prevMem.distance_meters,
        location_permission: prevMem.location_permission,
        geofence_status: prevMem.geofence_status,
        address_text: item.address_text && item.address_text !== item.network_city
          ? item.address_text
          : prevMem.address_text || item.address_text,
      }
    : item;

  memoryTelemetryCache.set(uid, mergedItem);
  if (memoryTelemetryCache.size > 1500) {
    memoryTelemetryCache.clear();
    memoryTelemetryCache.set(uid, mergedItem);
  }

  const now = Date.now();
  const sig = buildTelemetrySignature(mergedItem);
  const prev = writeThrottleByUser.get(uid);
  if (!options.force && prev && prev.signature === sig && now - prev.at < 45_000) {
    return;
  }
  if (writeThrottleByUser.size > 1500) writeThrottleByUser.clear();
  writeThrottleByUser.set(uid, { signature: sig, at: now });

  if (now >= tableMissingUntilMs) {
    const { error } = await supabaseAdmin.rpc('upsert_user_device_telemetry_v1', {
      p_user_id: uid,
      p_nama: mergedItem.nama,
      p_role: mergedItem.role,
      p_kelas: mergedItem.kelas,
      p_device_category: mergedItem.device_category,
      p_device_brand: mergedItem.device_brand,
      p_device_model: mergedItem.device_model,
      p_os_name: mergedItem.os_name,
      p_browser_name: mergedItem.browser_name,
      p_is_exam_browser: mergedItem.is_exam_browser,
      p_is_standalone: mergedItem.is_standalone,
      p_ip_address: mergedItem.ip_address,
      p_network_city: mergedItem.network_city,
      p_latitude: mergedItem.latitude,
      p_longitude: mergedItem.longitude,
      p_accuracy_meters: mergedItem.accuracy_meters,
      p_distance_meters: mergedItem.distance_meters,
      p_is_mock_location: mergedItem.is_mock_location,
      p_location_permission: mergedItem.location_permission,
      p_geofence_status: mergedItem.geofence_status,
      p_address_text: mergedItem.address_text,
      p_current_path: mergedItem.current_path,
      p_exam_id: mergedItem.exam_id,
      p_user_agent: mergedItem.user_agent,
    });

    if (!error) return;
    if (!isMissingTelemetryRelationError(error)) {
      console.warn('[device-telemetry] RPC error:', error);
      return;
    }
    tableMissingUntilMs = now + 120_000;
  }

  // Fallback ke tabel logs dengan upsert per user_id agar tidak menumpuk baris
  // Jika latitude null dan bukan denied/mock, baca record lama di DB agar koordinat sebelumnya tidak tertimpa null.
  let finalFallbackItem = mergedItem;
  if (
    finalFallbackItem.latitude === null &&
    finalFallbackItem.longitude === null &&
    finalFallbackItem.location_permission !== 'denied' &&
    !finalFallbackItem.is_mock_location
  ) {
    try {
      const { data: existingLog } = await supabaseAdmin
        .from('logs')
        .select('details')
        .eq('log_id', `${TELEMETRY_LOG_PREFIX}${uid}`)
        .maybeSingle();
      const rawOld = String(existingLog?.details || '');
      if (rawOld.startsWith(TELEMETRY_DETAILS_PREFIX)) {
        const oldParsed = JSON.parse(rawOld.slice(TELEMETRY_DETAILS_PREFIX.length)) as StoredDeviceTelemetry;
        if (oldParsed?.latitude !== null && oldParsed?.longitude !== null) {
          finalFallbackItem = {
            ...finalFallbackItem,
            latitude: oldParsed.latitude,
            longitude: oldParsed.longitude,
            accuracy_meters: oldParsed.accuracy_meters,
            distance_meters: oldParsed.distance_meters,
            location_permission: oldParsed.location_permission,
            geofence_status: oldParsed.geofence_status,
            address_text: oldParsed.address_text || finalFallbackItem.address_text,
          };
          memoryTelemetryCache.set(uid, finalFallbackItem);
        }
      }
    } catch {
      // Abaikan
    }
  }

  try {
    await supabaseAdmin.from('logs').upsert(
      {
        log_id: `${TELEMETRY_LOG_PREFIX}${uid}`,
        user_id: uid,
        exam_id: finalFallbackItem.exam_id || 'GLOBAL',
        violation_count: 0,
        details: `${TELEMETRY_DETAILS_PREFIX}${JSON.stringify(finalFallbackItem)}`,
        created_at: finalFallbackItem.updated_at,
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

const TELEMETRY_SELECT_COLS = 'user_id, nama, role, is_super_admin, kelas, device_category, device_brand, device_model, os_name, browser_name, is_exam_browser, is_standalone, ip_address, network_city, latitude, longitude, accuracy_meters, is_mock_location, location_permission, geofence_status, distance_meters, address_text, current_path, exam_id, user_agent, updated_at';

  if (Date.now() >= tableMissingUntilMs) {
    const { data, error } = await supabaseAdmin
      .from('user_device_telemetry')
      .select(TELEMETRY_SELECT_COLS)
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
        .select('user_id, nama, role, is_super_admin, kelas, device_category, device_brand, device_model, os_name, browser_name, is_exam_browser, is_standalone, ip_address, network_city, latitude, longitude, accuracy_meters, is_mock_location, location_permission, geofence_status, distance_meters, address_text, current_path, exam_id, user_agent, updated_at')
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
