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

  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 180);
  const requireActive = options.requireActive ?? false;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const { data } = await supabaseAdmin
      .from('users')
      .select('user_id, role, kelas, session_token, is_active')
      .eq('user_id', uid)
      .limit(1);

    const user = (data?.[0] || null) as SessionUser | null;

    if (user && String(user.session_token || '') === tkn) {
      if (requireActive && !user.is_active) return null;
      if (options.requiredRole && user.role !== options.requiredRole) return null;
      if (options.allowRoles && !options.allowRoles.includes(user.role)) return null;
      if (options.denyRoles && options.denyRoles.includes(user.role)) return null;
      return user;
    }

    if (attempt < attempts) {
      await delay(baseDelayMs * attempt);
    }
  }

  return null;
}
