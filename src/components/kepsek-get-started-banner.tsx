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

  if (messages.length === 0) return null;

  return (
    <KepsekMessageOverlay
      messages={messages}
      context="get-started"
      recordSeenInSession={true}
    />
  );
}
