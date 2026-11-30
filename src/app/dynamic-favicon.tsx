'use client';

import { useEffect } from 'react';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';

function inferIconMime(url: string) {
  const clean = url.split('?')[0].toLowerCase();
  if (clean.endsWith('.ico')) return 'image/x-icon';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  return 'image/png';
}

function applyFavicon(url: string) {
  if (!url || typeof document === 'undefined') return;
  const mime = inferIconMime(url);
  const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
  for (const rel of rels) {
    let link = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.href = url;
    link.type = mime;
  }
}

export default function DynamicFavicon() {
  useEffect(() => {
    let active = true;

    async function loadFavicon() {
      try {
        const data = await fetchAppConfigClient();
        const url = String(data?.config?.app_favicon || '').trim();
        if (!active || !url) return;
        applyFavicon(url);
      } catch {
        // fallback ke favicon default
      }
    }

    void loadFavicon();
    return () => {
      active = false;
    };
  }, []);

  return null;
}
