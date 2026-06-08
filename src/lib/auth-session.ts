import { supabaseAdmin } from '@/lib/supabase';

export type SessionUser = {
  user_id: string;
  role: string;
  kelas: string | null;
  session_token: string | null;
  is_active: boolean | null;
};

type VerifySessionOptions = {
  attempts?: number;
  baseDelayMs?: number;
  requireActive?: boolean;
  requiredRole?: string;
  allowRoles?: string[];
  denyRoles?: string[];
};

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function verifySessionUser(
  userID: string,
  token: string,
  options: VerifySessionOptions = {}
): Promise<SessionUser | null> {
  const uid = String(userID || '').trim();
  const tkn = String(token || '').trim();

  if (!uid || !tkn) return null;

  const attempts = Math.max(1, options.attempts ?? 8);
  // Exponential backoff: 200ms, 400ms, 800ms, 1600ms, 3200ms, 6400ms, 12800ms, 25600ms
  // Increased from 6 to 8 attempts for better resilience during free tier resource exhaustion
  // More forgiving for Supabase free tier connection pool recovery
  const baseDelayMs = Math.max(200, options.baseDelayMs ?? 200);
  const requireActive = options.requireActive ?? false;

  const isAllowed = (user: SessionUser): boolean => {
    if (requireActive && !user.is_active) return false;
    if (options.requiredRole && user.role !== options.requiredRole) return false;
    if (options.allowRoles && !options.allowRoles.includes(user.role)) return false;
    if (options.denyRoles && options.denyRoles.includes(user.role)) return false;
    return true;
  };

  let lastReadError: unknown = null;
  let hasSuccessfulRead = false;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    // Coba cocokkan langsung user_id + session_token untuk mempercepat validasi token aktif.
    const { data: exactData, error: exactError } = await supabaseAdmin
      .from('users')
      .select('user_id, role, kelas, session_token, is_active')
      .eq('user_id', uid)
      .eq('session_token', tkn)
      .limit(1);

    if (exactError) {
      lastReadError = exactError;
    } else {
      hasSuccessfulRead = true;
      const exactUser = (exactData?.[0] || null) as SessionUser | null;
      if (exactUser && isAllowed(exactUser)) {
        return exactUser;
      }
    }

    // Fallback: cek berdasarkan user_id jika replika belum langsung sinkron.
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('user_id, role, kelas, session_token, is_active')
      .eq('user_id', uid)
      .limit(1);

    if (error) {
      lastReadError = error;
    } else {
      hasSuccessfulRead = true;
      const user = (data?.[0] || null) as SessionUser | null;

      if (user && String(user.session_token || '') === tkn) {
        if (isAllowed(user)) return user;
        return null;
      }
    }

    if (attempt < attempts) {
      // Exponential backoff: baseDelay * 2^(attempt-1)
      // Attempt 1: 200ms, 2: 400ms, 3: 800ms, etc.
      const exponentialDelay = baseDelayMs * Math.pow(2, attempt - 1);
      await delay(exponentialDelay);
    }
  }

  if (!hasSuccessfulRead && lastReadError) {
    throw new Error(`Gagal memverifikasi sesi: ${String(lastReadError)}`);
  }

  return null;
}
