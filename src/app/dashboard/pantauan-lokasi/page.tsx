'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function PantauanLokasiRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/dashboard/pengguna-online');
  }, [router]);

  return (
    <div className="flex items-center justify-center h-64 text-slate-500 text-xs">
      <i className="fas fa-circle-notch fa-spin mr-2 text-brand" />
      Mengalihkan ke menu Pengguna Online...
    </div>
  );
}
