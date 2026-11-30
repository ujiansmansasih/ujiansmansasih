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

let cachedPayload: AppConfigApiPayload | null = null;
let cachedAt = 0;
let inFlightRequest: Promise<AppConfigApiPayload | null> | null = null;
let listenerRegistered = false;

function ensureConfigUpdatedListener() {
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;
  window.addEventListener(CONFIG_UPDATED_EVENT, () => {
    cachedPayload = null;
    cachedAt = 0;
  });
}

export function invalidateClientConfigCache(): void {
  cachedPayload = null;
  cachedAt = 0;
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
