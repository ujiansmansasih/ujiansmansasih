import { supabaseAdmin } from '@/lib/supabase';

export type SessionUser = {
  user_id: string;
  role: string;
  kelas: string | null;
  session_token: string | null;
  is_active: boolean | null;
};

export type VerifySessionFailureReason =
  | 'missing_credentials'
  | 'not_found'
  | 'token_mismatch'
  | 'inactive'
  | 'role_denied';

export type VerifySessionResult =
  | { valid: true; user: SessionUser }
  | { valid: false; reason: VerifySessionFailureReason; user: SessionUser | null };

type VerifySessionOptions = {
  attempts?: number;
  baseDelayMs?: number;
  requireActive?: boolean;
  requiredRole?: string;
  allowRoles?: string[];
  denyRoles?: string[];
};

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function isRoleAndStatusAllowed(user: SessionUser, options: VerifySessionOptions): VerifySessionFailureReason | null {
  if (options.requireActive && !user.is_active) return 'inactive';
  if (options.requiredRole && user.role !== options.requiredRole) return 'role_denied';
  if (options.allowRoles && !options.allowRoles.includes(user.role)) return 'role_denied';
  if (options.denyRoles && options.denyRoles.includes(user.role)) return 'role_denied';
  return null;
}

/**
 * Memverifikasi sesi user dalam 1 query per percobaan.
 * Retry hanya dilakukan saat terjadi error koneksi/database, bukan saat token berbeda.
 */
export async function verifySessionUserDetailed(
  userID: string,
  token: string,
  options: VerifySessionOptions = {}
): Promise<VerifySessionResult> {
  const uid = String(userID || '').trim();
  const tkn = String(token || '').trim();

  if (!uid || !tkn) {
    return { valid: false, reason: 'missing_credentials', user: null };
  }

  const maxAttempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = Math.max(150, options.baseDelayMs ?? 150);

  let lastReadError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('user_id, role, kelas, session_token, is_active')
      .eq('user_id', uid)
      .maybeSingle();

    if (!error) {
      const user = (data || null) as SessionUser | null;
      if (!user) {
        return { valid: false, reason: 'not_found', user: null };
      }

      if (String(user.session_token || '').trim() !== tkn) {
        return { valid: false, reason: 'token_mismatch', user };
      }

      const denyReason = isRoleAndStatusAllowed(user, options);
      if (denyReason) {
        return { valid: false, reason: denyReason, user };
      }

      return { valid: true, user };
    }

    lastReadError = error;
    if (attempt < maxAttempts) {
      const exponentialDelay = baseDelayMs * Math.pow(1.5, attempt - 1);
      await delay(exponentialDelay);
    }
  }

  throw new Error(`Gagal memverifikasi sesi: ${String(lastReadError)}`);
}

export async function verifySessionUser(
  userID: string,
  token: string,
  options: VerifySessionOptions = {}
): Promise<SessionUser | null> {
  const result = await verifySessionUserDetailed(userID, token, options);
  return result.valid ? result.user : null;
}
