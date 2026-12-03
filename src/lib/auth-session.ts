import { supabaseAdmin } from '@/lib/supabase';
import { isMissingRpcError } from '@/lib/supabase-pagination';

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

export type AuthLookupUser = {
  user_id: string;
  nama?: string;
  password: string;
  role: string;
  kelas: string | null;
  nip?: string | null;
  nis?: string | null;
  session_token?: string | null;
  is_active: boolean | null;
};

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function pickExactOrCaseInsensitiveUser(
  rows: AuthLookupUser[],
  normalizedUserId: string
): AuthLookupUser | null {
  if (rows.length === 0) return null;
  const exact = rows.find((row) => String(row.user_id || '') === normalizedUserId);
  if (exact) return exact;
  const lowerTarget = normalizedUserId.toLowerCase();
  return rows.find((row) => String(row.user_id || '').toLowerCase() === lowerTarget) || null;
}

/**
 * Mencari user berdasarkan `user_id` secara aman dan hemat resource:
 * 1) Menggunakan B-tree index (`user_id IN (...)`) untuk kasus exact/UPPER/lower tanpa wildcard LIKE.
 * 2) Hanya fallback ke escaped `ILIKE` + verifikasi eksak di JS apabila ID bertipe mixed-case.
 */
export async function findUserByIdForAuth(
  userId: string,
  selectColumns: string,
  options: { attempts?: number; baseDelayMs?: number } = {}
): Promise<AuthLookupUser | null> {
  const uid = String(userId || '').trim();
  if (!uid) return null;

  const maxAttempts = Math.max(1, options.attempts ?? 2);
  const baseDelayMs = Math.max(120, options.baseDelayMs ?? 250);
  const caseCandidates = Array.from(new Set([uid, uid.toUpperCase(), uid.toLowerCase()]));

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select(selectColumns)
      .in('user_id', caseCandidates)
      .limit(3);

    if (!error) {
      const matched = pickExactOrCaseInsensitiveUser((data || []) as unknown as AuthLookupUser[], uid);
      if (matched) return matched;

      // Gunakan RPC terindeks LOWER(user_id) agar mixed-case / typo tidak memicu sequential scan ILIKE.
      const { data: rpcData, error: rpcError } = await supabaseAdmin
        .rpc('find_user_by_id_ci', { p_user_id: uid })
        .select(selectColumns);

      if (!rpcError) {
        return pickExactOrCaseInsensitiveUser((rpcData || []) as unknown as AuthLookupUser[], uid);
      }

      if (isMissingRpcError(rpcError)) {
        const { data: fallbackData, error: fallbackError } = await supabaseAdmin
          .from('users')
          .select(selectColumns)
          .ilike('user_id', escapeLikePattern(uid))
          .limit(5);

        if (!fallbackError) {
          return pickExactOrCaseInsensitiveUser((fallbackData || []) as unknown as AuthLookupUser[], uid);
        }

        lastError = fallbackError;
      } else {
        lastError = rpcError;
      }
    } else {
      lastError = error;
    }

    if (attempt < maxAttempts) {
      const jitterMs = Math.floor(Math.random() * 120);
      await delay(baseDelayMs * attempt + jitterMs);
    }
  }

  throw new Error(`Gagal mencari user auth: ${String(lastError)}`);
}

const STAFF_ROLES = new Set(['Admin', 'Super Admin', 'Kepala Sekolah', 'Guru']);
const MAX_STAFF_SESSION_TOKENS = 5;

export function isStaffRole(role: string | null | undefined): boolean {
  return STAFF_ROLES.has(String(role || '').trim());
}

function normalizeRoleForAccess(role: string | null | undefined): string {
  const clean = String(role || '').trim();
  if (clean === 'Super Admin') return 'Admin';
  return clean;
}

export function parseSessionTokens(raw: string | null | undefined): string[] {
  return String(raw || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

export function mergeStaffSessionToken(
  existingRaw: string | null | undefined,
  newToken: string
): string {
  const cleanNew = String(newToken || '').trim();
  if (!cleanNew) return '';
  const existing = parseSessionTokens(existingRaw).filter((t) => t !== cleanNew);
  existing.push(cleanNew);
  return existing.slice(-MAX_STAFF_SESSION_TOKENS).join(',');
}

export function removeSessionTokenFromList(
  existingRaw: string | null | undefined,
  tokenToRemove: string
): string {
  const cleanRemove = String(tokenToRemove || '').trim();
  if (!cleanRemove) return String(existingRaw || '').trim();
  return parseSessionTokens(existingRaw)
    .filter((t) => t !== cleanRemove)
    .join(',');
}

export function matchesSessionToken(
  storedToken: string | null | undefined,
  incomingToken: string,
  role: string | null | undefined
): boolean {
  const cleanIncoming = String(incomingToken || '').trim();
  if (!cleanIncoming) return false;
  if (isStaffRole(role)) {
    return parseSessionTokens(storedToken).includes(cleanIncoming);
  }
  return String(storedToken || '').trim() === cleanIncoming;
}

function isRoleAndStatusAllowed(user: SessionUser, options: VerifySessionOptions): VerifySessionFailureReason | null {
  if (options.requireActive && !user.is_active) return 'inactive';
  const normalizedUserRole = normalizeRoleForAccess(user.role);
  if (options.requiredRole) {
    const normalizedRequired = normalizeRoleForAccess(options.requiredRole);
    if (user.role !== options.requiredRole && normalizedUserRole !== normalizedRequired) {
      return 'role_denied';
    }
  }
  if (options.allowRoles) {
    const allowedNormalized = options.allowRoles.map(normalizeRoleForAccess);
    if (!options.allowRoles.includes(user.role) && !allowedNormalized.includes(normalizedUserRole)) {
      return 'role_denied';
    }
  }
  if (options.denyRoles) {
    const deniedNormalized = options.denyRoles.map(normalizeRoleForAccess);
    if (options.denyRoles.includes(user.role) || deniedNormalized.includes(normalizedUserRole)) {
      return 'role_denied';
    }
  }
  return null;
}

/**
 * Memverifikasi sesi user dalam 1 query per percobaan.
 * Retry hanya dilakukan saat terjadi error koneksi/database, bukan saat token berbeda.
 * Untuk staf (Admin, Super Admin, Kepala Sekolah, Guru), mendukung multi-sesi hingga 5 token aktif.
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
  const baseDelayMs = Math.max(100, options.baseDelayMs ?? 120);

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

      if (!matchesSessionToken(user.session_token, tkn, user.role)) {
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
      const jitterMs = Math.floor(Math.random() * 100);
      const exponentialDelay = baseDelayMs * Math.pow(1.5, attempt - 1) + jitterMs;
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

function readNonEmptyString(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function extractBearerToken(headerValue: string | null): string {
  const raw = String(headerValue || '').trim();
  if (!raw) return '';
  if (/^bearer\s+/i.test(raw)) {
    return raw.replace(/^bearer\s+/i, '').trim();
  }
  return '';
}

export function extractRequestCredentials(
  request: Request,
  body?: Record<string, unknown> | null
): { userID: string; token: string } {
  const url = new URL(request.url);
  const bearer = extractBearerToken(request.headers.get('authorization'));
  const headerToken = readNonEmptyString(request.headers.get('x-session-token'));
  const headerUser =
    readNonEmptyString(request.headers.get('x-user-id')) ||
    readNonEmptyString(request.headers.get('x-admin-id'));

  const bodyUser = body
    ? readNonEmptyString(body.userID ?? body.adminID ?? body.userId ?? body.user_id)
    : '';
  const bodyToken = body
    ? readNonEmptyString(body.token ?? body.session_token ?? body.sessionToken)
    : '';

  const queryUser =
    readNonEmptyString(url.searchParams.get('userID')) ||
    readNonEmptyString(url.searchParams.get('adminID')) ||
    readNonEmptyString(url.searchParams.get('userId'));
  const queryToken =
    readNonEmptyString(url.searchParams.get('token')) ||
    readNonEmptyString(url.searchParams.get('session_token')) ||
    readNonEmptyString(url.searchParams.get('sessionToken'));

  return {
    userID: headerUser || bodyUser || queryUser,
    token: bearer || headerToken || bodyToken || queryToken,
  };
}
