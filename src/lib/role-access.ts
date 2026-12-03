export const LEGACY_SUPER_ADMIN_ID = 'smansasihsmart';

export const GURU_BLOCKED_PATH_PREFIXES = [
  '/dashboard/exams',
  '/dashboard/users',
  '/dashboard/kartu-ujian',
  '/dashboard/monitor',
  '/dashboard/pengguna-online',
  '/dashboard/pantauan-lokasi',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/analisis-ujian',
  '/dashboard/pesan-ujian',
  '/dashboard/config',
];

// Kepala Sekolah mendapat akses penuh ke seluruh 10 menu kapasitasnya (termasuk Analisis Ujian).
export const KEPALA_SEKOLAH_BLOCKED_PATH_PREFIXES = [
  '/dashboard/exams',
  '/dashboard/users',
  '/dashboard/kartu-ujian',
  '/dashboard/ujian-susulan',
  '/dashboard/remidi-ujian',
  '/dashboard/config',
];

function cleanStr(value: unknown): string {
  return String(value || '').trim();
}

export function isSuperAdminAccount(role: unknown, userId?: unknown): boolean {
  const cleanRole = cleanStr(role);
  const cleanId = cleanStr(userId).toLowerCase();
  if (cleanRole === 'Super Admin') return true;
  if (cleanId === LEGACY_SUPER_ADMIN_ID && (!cleanRole || cleanRole === 'Admin' || cleanRole === 'Super Admin')) {
    return true;
  }
  return false;
}

export function isAdminOrSuperRole(role: unknown): boolean {
  const cleanRole = cleanStr(role);
  return cleanRole === 'Admin' || cleanRole === 'Super Admin';
}

export function isKepalaSekolahRole(role: unknown): boolean {
  return cleanStr(role) === 'Kepala Sekolah';
}

export function isAdminOrKepsekRole(role: unknown): boolean {
  const cleanRole = cleanStr(role);
  return cleanRole === 'Admin' || cleanRole === 'Super Admin' || cleanRole === 'Kepala Sekolah';
}

export function isGuruRole(role: unknown): boolean {
  return cleanStr(role) === 'Guru';
}

export function isStaffDashboardRole(role: unknown): boolean {
  const cleanRole = cleanStr(role);
  return (
    cleanRole === 'Super Admin' ||
    cleanRole === 'Admin' ||
    cleanRole === 'Kepala Sekolah' ||
    cleanRole === 'Guru'
  );
}

export function isProtectedAccount(role: unknown, userId?: unknown): boolean {
  return isSuperAdminAccount(role, userId) || isKepalaSekolahRole(role);
}

function matchesPathPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function canAccessDashboardPath(role: unknown, userId: unknown, pathname: string): boolean {
  if (isSuperAdminAccount(role, userId)) return true;

  const cleanRole = cleanStr(role);
  if (cleanRole === 'Guru') {
    return !matchesPathPrefix(pathname, GURU_BLOCKED_PATH_PREFIXES);
  }
  if (cleanRole === 'Kepala Sekolah') {
    return !matchesPathPrefix(pathname, KEPALA_SEKOLAH_BLOCKED_PATH_PREFIXES);
  }
  if (cleanRole === 'Admin') {
    return !matchesPathPrefix(pathname, ['/dashboard/config', '/dashboard/pesan-ujian']);
  }
  return false;
}

export function createAuthHeaders(
  session: { userID?: string | null; token?: string | null } | null | undefined,
  includeAdminHeader = false
): Record<string, string> {
  const headers: Record<string, string> = {};
  const uid = cleanStr(session?.userID);
  const token = cleanStr(session?.token);
  if (uid) {
    headers['x-user-id'] = uid;
    if (includeAdminHeader) headers['x-admin-id'] = uid;
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}
