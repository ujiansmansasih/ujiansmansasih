import { createClient } from '@supabase/supabase-js';

if (typeof window !== 'undefined') {
  throw new Error('src/lib/supabase.ts hanya boleh dijalankan di sisi server.');
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false },
  db: { schema: 'public' },
  global: {
    fetch: (url, options = {}) => {
      // Fail-fast timeout untuk mencegah zombie connections & pool exhaustion saat 300+ user serentak:
      // - Storage upload: 60 detik untuk file gambar/dokumen besar
      // - Query reguler: 12 detik agar tidak menahan slot serverless & antrean PostgREST berlarut-larut
      const isStorage = String(url).includes('/storage/');
      return fetch(url, {
        ...options,
        signal: AbortSignal.timeout(isStorage ? 60000 : 12000),
      });
    },
  },
});
