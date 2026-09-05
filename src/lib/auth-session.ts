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

  const maxAttempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = Math.max(150, options.baseDelayMs ?? 150);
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
  let seenMismatchedTokenCount = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // 1. Coba cocokkan langsung user_id + session_token (Fast Path: 1 Query)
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

    // 2. Fallback: cek berdasarkan user_id jika ada perbedaan token / replika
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

      if (user) {
        if (String(user.session_token || '') === tkn) {
          if (isAllowed(user)) return user;
          return null;
        } else {
          // Token di DB berbeda dengan token request
          seenMismatchedTokenCount++;
          // Berikan 1 kali toleransi retry untuk lag replikasi DB, jika tetap beda langsung return null
          if (seenMismatchedTokenCount >= 2) {
            return null;
          }
        }
      } else {
        // User tidak ditemukan sama sekali di DB
        return null;
      }
    }

    if (attempt < maxAttempts) {
      const exponentialDelay = baseDelayMs * Math.pow(1.5, attempt - 1);
      await delay(exponentialDelay);
    }
  }

  if (!hasSuccessfulRead && lastReadError) {
    throw new Error(`Gagal memverifikasi sesi: ${String(lastReadError)}`);
  }

  return null;
}
