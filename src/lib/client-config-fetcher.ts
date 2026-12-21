// src/lib/client-config-fetcher.ts
// Deduplikasi & cache singkat client-side untuk GET /api/config agar DynamicFavicon,
// LoginPage, DashboardLayout, dan halaman dashboard tidak mengirim request ganda serentak.

import { CONFIG_UPDATED_EVENT } from '@/lib/app-config-utils';

export type AppConfigApiPayload = {
  config?: Record<string, string>;
  listKelas?: string[];
  listMapel?: string[];
};

const CLIENT_CONFIG_TTL_MS = 30_000;
const MASTER_CONFIG_LOCAL_KEY = 'simutu_master_config_cache_v1';
const MASTER_CONFIG_DAILY_TTL_MS = 24 * 60 * 60 * 1000;

let cachedPayload: AppConfigApiPayload | null = null;
let cachedAt = 0;
let inFlightRequest: Promise<AppConfigApiPayload | null> | null = null;
let listenerRegistered = false;

function readLocalMasterConfig(): AppConfigApiPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MASTER_CONFIG_LOCAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; payload?: AppConfigApiPayload };
    if (!parsed?.savedAt || !parsed?.payload) return null;
    if (Date.now() - parsed.savedAt > MASTER_CONFIG_DAILY_TTL_MS) {
      window.localStorage.removeItem(MASTER_CONFIG_LOCAL_KEY);
      return null;
    }
    return parsed.payload;
  } catch {
    return null;
  }
}

function writeLocalMasterConfig(payload: AppConfigApiPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      MASTER_CONFIG_LOCAL_KEY,
      JSON.stringify({ savedAt: Date.now(), payload })
    );
  } catch {
    // Abaikan jika storage penuh atau diblokir.
  }
}

export function clearClientConfigCache(): void {
  cachedPayload = null;
  cachedAt = 0;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(MASTER_CONFIG_LOCAL_KEY);
    } catch {
      // Abaikan.
    }
  }
}

function ensureConfigUpdatedListener() {
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;
  window.addEventListener(CONFIG_UPDATED_EVENT, () => {
    clearClientConfigCache();
  });
}

export function invalidateClientConfigCache(): void {
  clearClientConfigCache();
}

export async function fetchAppConfigClient(options: {
  force?: boolean;
  timeoutMs?: number;
} = {}): Promise<AppConfigApiPayload | null> {
  ensureConfigUpdatedListener();

  const force = Boolean(options.force);
  const now = Date.now();
  if (!force && cachedPayload && now - cachedAt < CLIENT_CONFIG_TTL_MS) {
    return cachedPayload;
  }

  if (!force && !cachedPayload) {
    const localCached = readLocalMasterConfig();
    if (localCached) {
      cachedPayload = localCached;
      cachedAt = now;
      return localCached;
    }
  }

  if (!force && inFlightRequest) {
    return inFlightRequest;
  }

  const timeoutMs = Math.max(1000, options.timeoutMs ?? 5000);

  let requestPromise: Promise<AppConfigApiPayload | null> | null = null;
  requestPromise = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch('/api/config', {
        cache: force ? 'no-store' : 'default',
        signal: controller?.signal,
      });
      if (!res.ok) return cachedPayload;
      const data = (await res.json()) as AppConfigApiPayload;
      cachedPayload = data;
      cachedAt = Date.now();
      writeLocalMasterConfig(data);
      return data;
    } catch {
      return cachedPayload;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (inFlightRequest === requestPromise) {
        inFlightRequest = null;
      }
    }
  })();

  if (!force) {
    inFlightRequest = requestPromise;
  }
  return requestPromise;
}
