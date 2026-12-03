export const KEPSEK_MESSAGES_CONFIG_KEY = 'kepsek_messages_config';
export const MAX_KEPSEK_MESSAGES = 12;
export const MAX_KEPSEK_MESSAGE_LENGTH = 600;
export const MAX_KEPSEK_TITLE_LENGTH = 80;
export const MIN_KEPSEK_DURATION_SECONDS = 4;
export const MAX_KEPSEK_DURATION_SECONDS = 25;
export const DEFAULT_KEPSEK_DURATION_SECONDS = 8;

export const POST_LOGIN_KEPSEK_MSG_KEY = 'simutu_postlogin_kepsek_messages';
export const SEEN_KEPSEK_MSG_PREFIX = 'simutu_seen_kepsek_msg_';
export const DEFAULT_KEPSEK_AVATAR_URL = '/avatar-kepsek-pria.webp';

export type KepsekPhotoMode = 'real' | 'avatar';

export type KepsekMessageTarget =
  | 'all'
  | 'all_guru'
  | 'specific_guru'
  | 'all_siswa'
  | 'specific_siswa';

export type KepsekMessageStatus = 'active' | 'scheduled' | 'expired' | 'draft';

export interface KepsekMessageItem {
  id: string;
  title: string;
  message: string;
  targetType: KepsekMessageTarget;
  targetUserIds: string[];
  durationSeconds: number;
  isActive: boolean;
  activatedAt: string | null;
  startAt: string | null;
  endAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  senderName: string;
  senderTitle: string;
}

export interface KepsekMessagesConfig {
  photoMode: KepsekPhotoMode;
  photoUrl: string;
  senderName: string;
  senderTitle: string;
  messages: KepsekMessageItem[];
}

export interface PublicKepsekMessageItem {
  id: string;
  title: string;
  message: string;
  targetType: KepsekMessageTarget;
  durationSeconds: number;
  activatedAt: string | null;
  updatedAt: string;
  senderName: string;
  senderTitle: string;
  photoUrl: string;
}

export interface KepsekMessageTemplate {
  id: string;
  label: string;
  targetType: KepsekMessageTarget;
  title: string;
  message: string;
  durationSeconds: number;
}

export const KEPSEK_TARGET_OPTIONS: Array<{
  value: KepsekMessageTarget;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'all',
    label: 'Seluruh User (Guru & Siswa)',
    shortLabel: 'Seluruh Guru & Siswa',
    description: 'Tampil otomatis setelah login untuk seluruh pengguna (Guru, Siswa, Admin, maupun Kepala Sekolah).',
  },
  {
    value: 'all_guru',
    label: 'Hanya Seluruh Guru',
    shortLabel: 'Seluruh Guru',
    description: 'Hanya tampil setelah Bapak/Ibu Guru login ke dashboard.',
  },
  {
    value: 'specific_guru',
    label: 'Guru Tertentu',
    shortLabel: 'Guru Tertentu',
    description: 'Hanya tampil bagi guru yang dipilih setelah login ke dashboard.',
  },
  {
    value: 'all_siswa',
    label: 'Hanya Seluruh Siswa',
    shortLabel: 'Seluruh Siswa',
    description: 'Hanya tampil bagi siswa setelah berhasil login sesi ujian.',
  },
  {
    value: 'specific_siswa',
    label: 'Siswa Tertentu',
    shortLabel: 'Siswa Tertentu',
    description: 'Hanya tampil bagi siswa yang dipilih setelah berhasil login.',
  },
];

export const KEPSEK_MESSAGE_TEMPLATES: KepsekMessageTemplate[] = [
  {
    id: 'all-tata-tertib',
    label: 'Seluruh User — Tata Tertib & Semangat Ujian',
    targetType: 'all',
    title: 'Pesan Kepala Sekolah',
    message:
      'Selamat melaksanakan ujian dengan baik, jujur, dan sesuai tata tertib ujian. Jaga fokus, kerjakan dengan penuh tanggung jawab, dan raih hasil terbaik. Selamat melaksanakan ujian!',
    durationSeconds: 8,
  },
  {
    id: 'all-resmi',
    label: 'Seluruh User — Sambutan Resmi Pelaksanaan Ujian',
    targetType: 'all',
    title: 'Arahan Kepala Sekolah',
    message:
      'Bapak/Ibu Guru dan seluruh peserta didik yang kami banggakan, selamat melaksanakan ujian dengan baik dan tertib sesuai tata tertib ujian. Semoga pelaksanaan berjalan lancar dan membawa prestasi terbaik.',
    durationSeconds: 9,
  },
  {
    id: 'guru-semua',
    label: 'Seluruh Guru — Apresiasi & Pengawasan',
    targetType: 'all_guru',
    title: 'Pesan untuk Bapak/Ibu Guru',
    message:
      'Terima kasih kepada Bapak/Ibu Guru atas dedikasi dalam penyusunan soal dan pengawasan ujian. Mari kita jaga pelaksanaan ujian agar berlangsung tertib, objektif, dan lancar.',
    durationSeconds: 8,
  },
  {
    id: 'guru-tertentu',
    label: 'Guru Tertentu — Koordinasi Kesiapan Soal',
    targetType: 'specific_guru',
    title: 'Koordinasi Kepala Sekolah',
    message:
      'Yth. Bapak/Ibu Guru, mohon berkenan memastikan kembali kesiapan soal, kisi-kisi, atau jadwal pengawasan hari ini sesuai ketentuan. Terima kasih atas kerja samanya.',
    durationSeconds: 9,
  },
  {
    id: 'siswa-semua',
    label: 'Seluruh Siswa — Motivasi & Kejujuran',
    targetType: 'all_siswa',
    title: 'Pesan untuk Peserta Didik',
    message:
      'Anak-anakku sekalian, kerjakan ujian dengan tenang, teliti, dan jujur. Patuhi seluruh tata tertib ujian agar usaha kalian membuahkan hasil yang membanggakan. Selamat melaksanakan ujian!',
    durationSeconds: 8,
  },
  {
    id: 'siswa-tertentu',
    label: 'Siswa Tertentu — Pengingat Khusus',
    targetType: 'specific_siswa',
    title: 'Pesan Khusus Kepala Sekolah',
    message:
      'Semangat mengikuti ujian hari ini. Pastikan memperhatikan sisa waktu dan mematuhi tata tertib ujian dengan disiplin. Jika ada kendala teknis, segera laporkan ke pengawas ruangan.',
    durationSeconds: 8,
  },
];

const VALID_TARGETS = new Set<KepsekMessageTarget>([
  'all',
  'all_guru',
  'specific_guru',
  'all_siswa',
  'specific_siswa',
]);

export function normalizeTargetType(raw: unknown): KepsekMessageTarget {
  const clean = String(raw || '').trim() as KepsekMessageTarget;
  return VALID_TARGETS.has(clean) ? clean : 'all';
}

export function clampDurationSeconds(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_KEPSEK_DURATION_SECONDS;
  return Math.min(
    MAX_KEPSEK_DURATION_SECONDS,
    Math.max(MIN_KEPSEK_DURATION_SECONDS, Math.round(num))
  );
}

export function normalizeTargetUserIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const clean = String(entry || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function normalizeOptionalIso(raw: unknown): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const date = new Date(clean);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function cleanText(raw: unknown, maxLen: number): string {
  return String(raw || '').trim().slice(0, maxLen);
}

export function getTargetShortLabel(targetType: KepsekMessageTarget): string {
  const found = KEPSEK_TARGET_OPTIONS.find((item) => item.value === targetType);
  return found ? found.shortLabel : 'Seluruh Guru & Siswa';
}

function normalizeMessageItem(raw: unknown): KepsekMessageItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = cleanText(obj.id, 80);
  const message = cleanText(obj.message, MAX_KEPSEK_MESSAGE_LENGTH);
  if (!id || !message) return null;

  const targetType = normalizeTargetType(obj.targetType);
  const targetUserIds =
    targetType === 'specific_guru' || targetType === 'specific_siswa'
      ? normalizeTargetUserIds(obj.targetUserIds)
      : [];

  const nowIso = new Date().toISOString();
  const createdAt = normalizeOptionalIso(obj.createdAt) || nowIso;
  const updatedAt = normalizeOptionalIso(obj.updatedAt) || createdAt;
  const isActive = Boolean(obj.isActive);

  return {
    id,
    title: cleanText(obj.title, MAX_KEPSEK_TITLE_LENGTH) || 'Pesan Kepala Sekolah',
    message,
    targetType,
    targetUserIds,
    durationSeconds: clampDurationSeconds(obj.durationSeconds),
    isActive,
    activatedAt: normalizeOptionalIso(obj.activatedAt),
    startAt: normalizeOptionalIso(obj.startAt),
    endAt: normalizeOptionalIso(obj.endAt),
    createdAt,
    updatedAt,
    createdBy: cleanText(obj.createdBy, 80),
    senderName: cleanText(obj.senderName, 100),
    senderTitle: cleanText(obj.senderTitle, 80) || 'Kepala Sekolah',
  };
}

export function createEmptyKepsekMessagesConfig(): KepsekMessagesConfig {
  return {
    photoMode: 'avatar',
    photoUrl: '',
    senderName: '',
    senderTitle: 'Kepala Sekolah',
    messages: [],
  };
}

export function normalizePhotoMode(raw: unknown, photoUrl?: string): KepsekPhotoMode {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'avatar') return 'avatar';
  if (clean === 'real') return 'real';
  return photoUrl ? 'real' : 'avatar';
}

export function resolveEffectiveKepsekPhotoUrl(
  config: Pick<KepsekMessagesConfig, 'photoMode' | 'photoUrl'>
): string {
  const realUrl = cleanText(config.photoUrl, 500);
  if (config.photoMode === 'avatar') {
    return DEFAULT_KEPSEK_AVATAR_URL;
  }
  if (realUrl) {
    return realUrl;
  }
  return DEFAULT_KEPSEK_AVATAR_URL;
}

/**
 * Mem-parse konfigurasi pesan Kepala Sekolah baik dari string JSON maupun map `config`.
 */
export function parseKepsekMessagesConfig(rawOrConfigMap: unknown): KepsekMessagesConfig {
  let rawValue: unknown = rawOrConfigMap;
  if (
    rawOrConfigMap &&
    typeof rawOrConfigMap === 'object' &&
    !Array.isArray(rawOrConfigMap) &&
    KEPSEK_MESSAGES_CONFIG_KEY in (rawOrConfigMap as Record<string, unknown>)
  ) {
    rawValue = (rawOrConfigMap as Record<string, unknown>)[KEPSEK_MESSAGES_CONFIG_KEY];
  }

  let parsedObj: Record<string, unknown> | null = null;
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return createEmptyKepsekMessagesConfig();
    try {
      const json = JSON.parse(trimmed);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        parsedObj = json as Record<string, unknown>;
      }
    } catch {
      return createEmptyKepsekMessagesConfig();
    }
  } else if (rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)) {
    parsedObj = rawValue as Record<string, unknown>;
  }

  if (!parsedObj) return createEmptyKepsekMessagesConfig();

  const rawMessages = Array.isArray(parsedObj.messages) ? parsedObj.messages : [];
  const messages = rawMessages
    .map(normalizeMessageItem)
    .filter((item): item is KepsekMessageItem => Boolean(item))
    .slice(0, MAX_KEPSEK_MESSAGES);

  const photoUrl = cleanText(parsedObj.photoUrl, 500);
  return {
    photoMode: normalizePhotoMode(parsedObj.photoMode, photoUrl),
    photoUrl,
    senderName: cleanText(parsedObj.senderName, 100),
    senderTitle: cleanText(parsedObj.senderTitle, 80) || 'Kepala Sekolah',
    messages,
  };
}

export function serializeKepsekMessagesConfig(config: KepsekMessagesConfig): string {
  const photoUrl = cleanText(config.photoUrl, 500);
  const normalized: KepsekMessagesConfig = {
    photoMode: normalizePhotoMode(config.photoMode, photoUrl),
    photoUrl,
    senderName: cleanText(config.senderName, 100),
    senderTitle: cleanText(config.senderTitle, 80) || 'Kepala Sekolah',
    messages: (config.messages || [])
      .map(normalizeMessageItem)
      .filter((item): item is KepsekMessageItem => Boolean(item))
      .slice(0, MAX_KEPSEK_MESSAGES),
  };
  return JSON.stringify(normalized);
}

export function getKepsekMessageStatus(
  msg: Pick<KepsekMessageItem, 'isActive' | 'startAt' | 'endAt'>,
  nowMs: number = Date.now()
): KepsekMessageStatus {
  if (!msg.isActive) return 'draft';

  const startMs = msg.startAt ? new Date(msg.startAt).getTime() : Number.NaN;
  if (Number.isFinite(startMs) && nowMs < startMs) {
    return 'scheduled';
  }

  const endMs = msg.endAt ? new Date(msg.endAt).getTime() : Number.NaN;
  if (Number.isFinite(endMs) && nowMs > endMs) {
    return 'expired';
  }

  return 'active';
}

export function isKepsekMessageCurrentlyActive(
  msg: Pick<KepsekMessageItem, 'isActive' | 'startAt' | 'endAt'>,
  nowMs: number = Date.now()
): boolean {
  return getKepsekMessageStatus(msg, nowMs) === 'active';
}

export function matchesKepsekMessageRecipient(
  msg: Pick<KepsekMessageItem, 'targetType' | 'targetUserIds'>,
  viewer: { role?: string | null; userId?: string | null } | null
): boolean {
  // Notif pesan hanya tampil setelah user berhasil login sesuai role masing-masing.
  if (!viewer || !String(viewer.role || '').trim()) {
    return false;
  }

  const role = String(viewer.role || '').trim();
  const userId = String(viewer.userId || '').trim().toLowerCase();

  switch (msg.targetType) {
    case 'all':
      return true;
    case 'all_guru':
      return role === 'Guru';
    case 'specific_guru':
      return (
        role === 'Guru' &&
        Boolean(userId) &&
        msg.targetUserIds.some((id) => id.trim().toLowerCase() === userId)
      );
    case 'all_siswa':
      return role === 'Siswa';
    case 'specific_siswa':
      return (
        role === 'Siswa' &&
        Boolean(userId) &&
        msg.targetUserIds.some((id) => id.trim().toLowerCase() === userId)
      );
    default:
      return false;
  }
}

function getSortTimestampMs(msg: KepsekMessageItem): number {
  const candidates = [msg.activatedAt, msg.updatedAt, msg.createdAt];
  for (const iso of candidates) {
    if (!iso) continue;
    const ms = new Date(iso).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

/**
 * Mengembalikan daftar pesan aktif yang berhak dilihat oleh viewer tanpa membocorkan targetUserIds.
 */
export function resolveActiveKepsekMessagesForViewer(
  config: KepsekMessagesConfig,
  viewer: { role?: string | null; userId?: string | null } | null,
  nowMs: number = Date.now()
): PublicKepsekMessageItem[] {
  const matching = (config.messages || [])
    .filter((msg) => isKepsekMessageCurrentlyActive(msg, nowMs))
    .filter((msg) => matchesKepsekMessageRecipient(msg, viewer))
    .sort((a, b) => getSortTimestampMs(b) - getSortTimestampMs(a));

  const effectivePhotoUrl = resolveEffectiveKepsekPhotoUrl(config);

  return matching.map((msg) => ({
    id: msg.id,
    title: msg.title || 'Pesan Kepala Sekolah',
    message: msg.message,
    targetType: msg.targetType,
    durationSeconds: clampDurationSeconds(msg.durationSeconds),
    activatedAt: msg.activatedAt,
    updatedAt: msg.updatedAt,
    senderName: msg.senderName || config.senderName || 'Kepala Sekolah',
    senderTitle: msg.senderTitle || config.senderTitle || 'Kepala Sekolah',
    photoUrl: effectivePhotoUrl,
  }));
}

export function getKepsekMessageSeenKey(msg: Pick<PublicKepsekMessageItem, 'id' | 'updatedAt' | 'activatedAt'>): string {
  return `${SEEN_KEPSEK_MSG_PREFIX}${msg.id}_${msg.activatedAt || msg.updatedAt}`;
}
