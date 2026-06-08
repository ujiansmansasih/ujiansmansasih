import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false },
  db: { schema: 'public' },
  global: {
    fetch: (url, options = {}) => {
      // Optimized timeout for Supabase free tier:
      // - Storage upload: 60 seconds (unchanged)
      // - Regular queries: 45 seconds (from 30s) - more forgiving for connection pool recovery
      const isStorage = String(url).includes('/storage/');
      return fetch(url, { 
        ...options, 
        signal: AbortSignal.timeout(isStorage ? 60000 : 45000) 
      });
    },
  },
});

export const supabase = createClient(supabaseUrl, supabaseAnonKey);