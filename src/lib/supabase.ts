import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false },
  db: { schema: 'public' },
  global: {
    fetch: (url, options = {}) => {
      // Further optimized timeout for Supabase free tier connection pool recovery:
      // - Storage upload: 70 seconds (extended from 60s for large files)
      // - Regular queries: 60 seconds (from 45s) - gives more time for connection pool recovery
      // - Prevents premature timeout errors during resource exhaustion periods
      // - Complements aggressive query interval optimization (90-120s)
      const isStorage = String(url).includes('/storage/');
      return fetch(url, { 
        ...options, 
        signal: AbortSignal.timeout(isStorage ? 70000 : 60000) 
      });
    },
  },
});

export const supabase = createClient(supabaseUrl, supabaseAnonKey);