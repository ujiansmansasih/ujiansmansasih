'use client';

import { useEffect, useState } from 'react';
import KepsekMessageOverlay from '@/components/kepsek-message-overlay';
import {
  getKepsekMessageSeenKey,
  POST_LOGIN_KEPSEK_MSG_KEY,
  type PublicKepsekMessageItem,
} from '@/lib/kepsek-message';
import { createAuthHeaders } from '@/lib/role-access';

interface KepsekPostLoginBannerProps {
  mode: 'dashboard' | 'exam';
  session: { userID?: string; token?: string; role?: string } | null;
}

function filterUnseen(items: PublicKepsekMessageItem[]): PublicKepsekMessageItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const seenIds = new Set<string>();
  const result: PublicKepsekMessageItem[] = [];

  for (const item of items) {
    if (!item?.id || !item?.message || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    try {
      if (sessionStorage.getItem(getKepsekMessageSeenKey(item)) === '1') {
        continue;
      }
    } catch {
      // Abaikan error sessionStorage
    }
    result.push(item);
  }
  return result;
}

export default function KepsekPostLoginBanner({
  mode,
  session,
}: KepsekPostLoginBannerProps) {
  const [messages, setMessages] = useState<PublicKepsekMessageItem[]>([]);

  useEffect(() => {
    if (!session?.userID || !session?.token) return;
    let active = true;

    let initial: PublicKepsekMessageItem[] = [];
    try {
      const raw = sessionStorage.getItem(POST_LOGIN_KEPSEK_MSG_KEY);
      if (raw) {
        sessionStorage.removeItem(POST_LOGIN_KEPSEK_MSG_KEY);
        const parsed = JSON.parse(raw) as PublicKepsekMessageItem[];
        initial = filterUnseen(parsed);
      }
    } catch {
      // Abaikan parse error
    }

    if (initial.length > 0) {
      setMessages(initial);
    }

    // Untuk dashboard staf (Guru/Admin/Kepsek), cek pesan aktif terbaru agar pesan yang baru dikirim tetap muncul saat membuka dashboard.
    // Untuk siswa di halaman ujian (/exam), cukup pakai payload login agar 0 query tambahan saat ujian berlangsung.
    if (mode !== 'dashboard') {
      return () => {
        active = false;
      };
    }

    async function loadActiveForStaff() {
      try {
        const res = await fetch('/api/pesan-ujian/active', {
          cache: 'no-store',
          headers: createAuthHeaders(session),
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          success?: boolean;
          messages?: PublicKepsekMessageItem[];
        };
        if (!active || !data?.success || !Array.isArray(data.messages)) return;
        const unseen = filterUnseen(data.messages);
        if (unseen.length > 0) {
          setMessages((prev) => {
            const byId = new Map<string, PublicKepsekMessageItem>();
            for (const item of prev) byId.set(item.id, item);
            for (const item of unseen) byId.set(item.id, item);
            return Array.from(byId.values());
          });
        }
      } catch {
        // Abaikan error non-kritis agar dashboard tetap berjalan lancar
      }
    }

    void loadActiveForStaff();

    return () => {
      active = false;
    };
  }, [mode, session?.userID, session?.token, session?.role]);

  if (messages.length === 0) return null;

  return (
    <KepsekMessageOverlay
      messages={messages}
      context={mode === 'exam' ? 'exam' : 'dashboard'}
      recordSeenInSession={true}
    />
  );
}
