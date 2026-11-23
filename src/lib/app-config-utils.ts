export const JENIS_UJIAN_OPTIONS = [
  'Asesmen Sumatif Tengah Semester',
  'Asesmen Sumatif Akhir Semester',
  'Asesmen Sumatif Akhir Tahun',
] as const;

export type JenisUjian = (typeof JENIS_UJIAN_OPTIONS)[number];

export const DEFAULT_JENIS_UJIAN: JenisUjian = 'Asesmen Sumatif Akhir Tahun';

export const BRAND_CONFIG_CACHE_KEY = 'public_brand_config_cache';
export const APP_CONFIG_CACHE_KEY = 'public_app_config_cache';
export const GET_STARTED_CACHE_KEY = 'simutu_getstarted_theme_cache';
export const CONFIG_UPDATED_EVENT = 'simutu-config-updated';

export function pickNonEmptyString(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed) return trimmed;
      continue;
    }
    if (typeof candidate === 'number' || typeof candidate === 'boolean') {
      const text = String(candidate).trim();
      if (text) return text;
    }
  }
  return '';
}

export function extractConfigMap(payload: unknown): Record<string, string> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {};
  }
  const obj = payload as Record<string, unknown>;
  const source =
    obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)
      ? (obj.config as Record<string, unknown>)
      : obj;

  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string') {
      result[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      result[key] = String(value);
    }
  }
  return result;
}

export function resolveActiveJenisUjian(
  payload: unknown,
  fallback: string = DEFAULT_JENIS_UJIAN
): string {
  const cfgMap = extractConfigMap(payload);
  return pickNonEmptyString(cfgMap.active_jenis_ujian, fallback);
}

export function getJenisUjianShortLabel(jenisUjian: string): string {
  const lower = String(jenisUjian || '').toLowerCase();
  if (!lower) return 'UJIAN';
  if (lower.includes('tengah semester') || /\b(pts|asts|uts|sts)\b/.test(lower)) {
    return 'ASTS';
  }
  if (lower.includes('akhir semester') || /\b(sas|asas|pas|uas)\b/.test(lower)) {
    return 'ASAS';
  }
  if (lower.includes('akhir tahun') || /\b(sat|pat|asat|ukk|psaj)\b/.test(lower)) {
    return 'SAT';
  }
  const letters = jenisUjian
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
  return letters || 'UJIAN';
}

function detectPeriodKey(raw: string): string | null {
  const lower = String(raw || '').toLowerCase().trim();
  if (!lower) return null;

  if (lower.includes('tengah semester') || /\b(pts|asts|uts|sts)\b/.test(lower)) {
    if (lower.includes('ganjil')) return 'ASTS_GANJIL';
    if (lower.includes('genap')) return 'ASTS_GENAP';
    return 'ASTS';
  }
  if (lower.includes('akhir semester') || /\b(sas|asas|pas|uas)\b/.test(lower)) {
    return 'ASAS';
  }
  if (lower.includes('akhir tahun') || /\b(sat|pat|asat|ukk|psaj)\b/.test(lower)) {
    return 'SAT';
  }
  return null;
}

function isConflictingPeriodLabel(candidate: string, activeJenisUjian: string): boolean {
  const activeKey = detectPeriodKey(activeJenisUjian);
  const candidateKey = detectPeriodKey(candidate);
  if (!activeKey || !candidateKey) return false;
  if (activeKey === candidateKey) return false;
  // Izinkan label singkat umum seperti "ASTS" ketika periode aktif ASTS Ganjil/Genap.
  if (candidateKey === 'ASTS' && activeKey.startsWith('ASTS_')) return false;
  return true;
}

export function resolveExamDisplayName(
  rawExamName: unknown,
  activeJenisUjian: string,
  fallback = ''
): string {
  const active = pickNonEmptyString(activeJenisUjian, DEFAULT_JENIS_UJIAN);
  const candidate = pickNonEmptyString(rawExamName);
  if (!candidate || isConflictingPeriodLabel(candidate, active)) {
    return active || fallback;
  }
  return candidate;
}

export function resolveExamShortName(
  rawNamaUjian: unknown,
  activeJenisUjian: string
): string {
  const active = pickNonEmptyString(activeJenisUjian, DEFAULT_JENIS_UJIAN);
  const defaultShort = getJenisUjianShortLabel(active);
  const candidate = pickNonEmptyString(rawNamaUjian);
  if (!candidate || isConflictingPeriodLabel(candidate, active)) {
    return defaultShort;
  }
  return candidate;
}

export function syncClientConfigCaches(cfg: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  const activeJenisUjian = pickNonEmptyString(cfg.active_jenis_ujian, DEFAULT_JENIS_UJIAN);
  const resolvedExamName = resolveExamDisplayName(
    pickNonEmptyString(cfg.exam_name, cfg.app_subtitle),
    activeJenisUjian,
    activeJenisUjian
  );
  const appName = pickNonEmptyString(cfg.app_name, 'SMA NEGERI 1 SUMBERASIH');
  const appSidebarTitle = pickNonEmptyString(cfg.app_sidebar_name, cfg.app_subtitle, appName, 'Ujian Online');
  const appLogo = pickNonEmptyString(cfg.app_logo, '/logosekolah.png');
  const appIcon = pickNonEmptyString(cfg.app_icon, cfg.app_logo, '/logosekolah.png');
  const appBackground = typeof cfg.app_background === 'string' ? cfg.app_background : '';
  const footerName = pickNonEmptyString(cfg.footer_name, 'UJIAN ONLINE SMANSASIH');

  try {
    localStorage.setItem(
      GET_STARTED_CACHE_KEY,
      JSON.stringify({
        theme: cfg.get_started_theme === 'custom' ? 'custom' : 'default',
        bgDesktop: cfg.get_started_bg_desktop || '',
        bgMobile: cfg.get_started_bg_mobile || '',
        appName,
        activeJenisUjian,
      })
    );
  } catch {
    // Abaikan error akses localStorage
  }

  try {
    localStorage.setItem(
      BRAND_CONFIG_CACHE_KEY,
      JSON.stringify({
        appTitle: appSidebarTitle,
        appIcon,
        activeJenisUjian,
      })
    );
  } catch {
    // Abaikan error akses localStorage
  }

  try {
    localStorage.setItem(
      APP_CONFIG_CACHE_KEY,
      JSON.stringify({
        app_name: appName,
        exam_name: resolvedExamName,
        app_logo: appLogo,
        app_background: appBackground,
        footer_name: footerName,
      })
    );
  } catch {
    // Abaikan error akses localStorage
  }

  try {
    window.dispatchEvent(new CustomEvent(CONFIG_UPDATED_EVENT, { detail: cfg }));
  } catch {
    // Abaikan error dispatch event
  }
}
