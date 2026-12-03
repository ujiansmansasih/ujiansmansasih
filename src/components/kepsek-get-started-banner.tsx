'use client';

import { useEffect, useState } from 'react';
import KepsekMessageOverlay from '@/components/kepsek-message-overlay';
import type { PublicKepsekMessageItem } from '@/lib/kepsek-message';

interface KepsekGetStartedBannerProps {
  initialMessages: PublicKepsekMessageItem[];
}

function getSignature(items: PublicKepsekMessageItem[]): string {
  return items
    .map((m) => `${m.id}:${m.updatedAt}:${m.activatedAt || ''}:${m.photoUrl}:${m.message}`)
    .join('|');
}

export default function KepsekGetStartedBanner({
  initialMessages,
}: KepsekGetStartedBannerProps) {
  const [messages, setMessages] = useState<PublicKepsekMessageItem[]>(initialMessages);

  useEffect(() => {
    setMessages((prev) =>
      getSignature(prev) === getSignature(initialMessages) ? prev : initialMessages
    );
  }, [initialMessages]);

  useEffect(() => {
    let active = true;

    async function refreshPublicMessages() {
      try {
        const res = await fetch('/api/pesan-ujian/active', {
          cache: 'no-store',
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          success?: boolean;
          messages?: PublicKepsekMessageItem[];
        };
        if (!active || !data?.success || !Array.isArray(data.messages)) return;
        const next = data.messages.filter((m) => Boolean(m?.id && m?.message));
        setMessages((prev) =>
          getSignature(prev) === getSignature(next) ? prev : next
        );
      } catch {
        // Abaikan error jaringan non-kritis di halaman Get Started
      }
    }

    void refreshPublicMessages();

    return () => {
      active = false;
    };
  }, []);

  if (messages.length === 0) return null;

  return (
    <KepsekMessageOverlay
      messages={messages}
      context="get-started"
      recordSeenInSession={true}
    />
  );
}
