import { supabaseAdmin } from '@/lib/supabase';

const CONFIG_CACHE_TTL_MS = 20_000;

let cachedConfigMap: Record<string, string> | null = null;
let cacheExpiresAt = 0;
let inFlightFetch: Promise<Record<string, string>> | null = null;

/**
 * Mengambil peta konfigurasi dari tabel `config` dengan cache memori ber-TTL singkat (20 detik)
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

export function invalidateConfigCache(): void {
  cachedConfigMap = null;
  cacheExpiresAt = 0;
}
