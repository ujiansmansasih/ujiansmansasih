import { supabaseAdmin } from '@/lib/supabase';

const CONFIG_CACHE_TTL_MS = 60_000;
const MASTER_DATA_CACHE_TTL_MS = 60_000;

export type CachedMasterDataRow = {
  list_kelas: unknown;
  list_mapel: unknown;
};

let cachedConfigMap: Record<string, string> | null = null;
let cacheExpiresAt = 0;
let inFlightFetch: Promise<Record<string, string>> | null = null;

let cachedMasterRows: CachedMasterDataRow[] | null = null;
let masterCacheExpiresAt = 0;
let inFlightMasterFetch: Promise<CachedMasterDataRow[]> | null = null;

/**
 * Mengambil peta konfigurasi dari tabel `config` dengan cache memori ber-TTL singkat (30 detik)
 * dan request coalescing untuk menghindari lonjakan query identik saat ujian serentak.
 */
export async function getCachedConfigMap(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedConfigMap && now < cacheExpiresAt) {
    return cachedConfigMap;
  }

  if (inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    try {
      const { data, error } = await supabaseAdmin.from('config').select('key, value');
      if (error) {
        return cachedConfigMap || {};
      }
      const nextMap: Record<string, string> = {};
      for (const row of data || []) {
        if (row?.key) {
          nextMap[String(row.key)] = String(row.value ?? '');
        }
      }
      cachedConfigMap = nextMap;
      cacheExpiresAt = Date.now() + CONFIG_CACHE_TTL_MS;
      return nextMap;
    } catch {
      return cachedConfigMap || {};
    } finally {
      inFlightFetch = null;
    }
  })();

  return inFlightFetch;
}

/**
 * Mengambil baris `master_data` (daftar kelas & mapel) dengan cache memori 30 detik
 * dan request coalescing agar `/api/config` tidak memukul database berulang kali.
 */
export async function getCachedMasterDataRows(): Promise<CachedMasterDataRow[]> {
  const now = Date.now();
  if (cachedMasterRows && now < masterCacheExpiresAt) {
    return cachedMasterRows;
  }

  if (inFlightMasterFetch) {
    return inFlightMasterFetch;
  }

  inFlightMasterFetch = (async () => {
    try {
      const { data, error } = await supabaseAdmin
        .from('master_data')
        .select('list_kelas, list_mapel');
      if (error) {
        return cachedMasterRows || [];
      }
      cachedMasterRows = (data || []) as CachedMasterDataRow[];
      masterCacheExpiresAt = Date.now() + MASTER_DATA_CACHE_TTL_MS;
      return cachedMasterRows;
    } catch {
      return cachedMasterRows || [];
    } finally {
      inFlightMasterFetch = null;
    }
  })();

  return inFlightMasterFetch;
}

export function invalidateConfigCache(): void {
  cachedConfigMap = null;
  cacheExpiresAt = 0;
  cachedMasterRows = null;
  masterCacheExpiresAt = 0;
}
