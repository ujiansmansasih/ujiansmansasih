// src/lib/device-telemetry.ts
// Parser merk/tipe perangkat (HP/Laptop), sistem operasi/aplikasi,
// perhitungan jarak geofence Haversine, serta reverse-geocoding alamat ber-cache.

import type { NextRequest } from 'next/server';
import { parseExamBrowserTokens } from './exam-browser';
import { getClientIp } from './ip-check';

export type DeviceCategory = 'HP' | 'Tablet' | 'Laptop / PC';

export interface ClientHintsInput {
  brand?: string | null;
  model?: string | null;
  platform?: string | null;
  platformVersion?: string | null;
  mobile?: boolean | null;
  isStandalone?: boolean | null;
}

export interface ParsedDeviceDetails {
  deviceCategory: DeviceCategory;
  deviceBrand: string;
  deviceModel: string;
  osName: string;
  browserName: string;
  isExamBrowser: boolean;
  isStandalone: boolean;
}

export type LocationPermissionState = 'granted' | 'denied' | 'unavailable' | 'prompt' | 'unknown';
export type GeofenceStatus =
  | 'in_school'
  | 'outside_school'
  | 'mock_gps'
  | 'permission_denied'
  | 'unavailable'
  | 'unconfigured';

export interface GeofenceEvaluation {
  enabled: boolean;
  mode: 'monitor' | 'block';
  status: GeofenceStatus;
  distanceMeters: number | null;
  allowedRadiusMeters: number;
  blocked: boolean;
  message?: string;
}

const DEFAULT_GEOFENCE_RADIUS_M = 150;
const MIN_GEOFENCE_RADIUS_M = 30;
const MAX_GEOFENCE_RADIUS_M = 10_000;

const BRAND_RULES: Array<{ brand: string; pattern: RegExp }> = [
  { brand: 'Apple', pattern: /\b(iphone|ipad|ipod|macintosh|mac os|macbook)\b/i },
  { brand: 'Samsung', pattern: /\b(samsung|sm-[a-z0-9]+|gt-[a-z0-9]+|galaxy)\b/i },
  { brand: 'Xiaomi / Redmi / POCO', pattern: /\b(xiaomi|redmi|poco|mi\s?\d+|m20\d{2}|m21\d{2}|2[1-4]\d{2}[a-z0-9]{4,})\b/i },
  { brand: 'OPPO', pattern: /\b(oppo|cph\d{4}|pe[a-z0-9]{4}|reno)\b/i },
  { brand: 'Vivo', pattern: /\b(vivo|v2\d{3}|iqoo)\b/i },
  { brand: 'Realme', pattern: /\b(realme|rmx\d{4})\b/i },
  { brand: 'Infinix', pattern: /\b(infinix|x6\d{3})\b/i },
  { brand: 'Tecno', pattern: /\b(tecno)\b/i },
  { brand: 'ASUS', pattern: /\b(asus|rog|zenfone)\b/i },
  { brand: 'Lenovo', pattern: /\b(lenovo|thinkpad|ideapad|yoga)\b/i },
  { brand: 'Acer', pattern: /\b(acer|predator|aspire)\b/i },
  { brand: 'HP', pattern: /\b(hewlett|hp\s|pavilion|elitebook|probook|victus)\b/i },
  { brand: 'Dell', pattern: /\b(dell|latitude|inspiron|xps)\b/i },
  { brand: 'Huawei', pattern: /\b(huawei|honor)\b/i },
  { brand: 'Google Pixel', pattern: /\b(pixel\s?\d*)\b/i },
  { brand: 'OnePlus', pattern: /\b(oneplus)\b/i },
  { brand: 'Nokia', pattern: /\b(nokia)\b/i },
  { brand: 'Sony', pattern: /\b(sony|xperia)\b/i },
];

function cleanStr(raw: unknown, maxLen = 120): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

function capitalizeBrand(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'samsung') return 'Samsung';
  if (lower === 'xiaomi' || lower === 'redmi' || lower === 'poco') return 'Xiaomi / Redmi / POCO';
  if (lower === 'oppo') return 'OPPO';
  if (lower === 'vivo') return 'Vivo';
  if (lower === 'realme') return 'Realme';
  if (lower === 'apple') return 'Apple';
  if (lower === 'asus') return 'ASUS';
  if (lower === 'hp') return 'HP';
  if (lower === 'infinix') return 'Infinix';
  if (lower === 'tecno') return 'Tecno';
  if (lower === 'huawei') return 'Huawei';
  if (lower === 'google') return 'Google Pixel';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function detectBrandFromText(text: string): string {
  for (const rule of BRAND_RULES) {
    if (rule.pattern.test(text)) return rule.brand;
  }
  return '';
}

function extractAndroidModelFromUa(ua: string): string {
  // Contoh UA: Mozilla/5.0 (Linux; Android 13; SM-A546E Build/...) atau (Linux; Android 10; K)
  const match = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);
  if (!match?.[1]) return '';
  const candidate = match[1].trim();
  if (!candidate || candidate === 'K' || candidate.toLowerCase() === 'wv') return '';
  return candidate.slice(0, 64);
}

function parseOsName(ua: string, hints?: ClientHintsInput): string {
  const platformHint = cleanStr(hints?.platform, 32);
  const platformVer = cleanStr(hints?.platformVersion, 32);

  if (/android/i.test(ua) || platformHint.toLowerCase() === 'android') {
    const m = ua.match(/Android\s+([0-9.]+)/i);
    const ver = platformVer.split('.')[0] || m?.[1] || '';
    return ver ? `Android ${ver}` : 'Android';
  }
  if (/iphone|ipad|ipod/i.test(ua) || platformHint.toLowerCase() === 'ios') {
    const m = ua.match(/OS\s+([0-9_]+)/i);
    const ver = m?.[1]?.replace(/_/g, '.') || platformVer;
    const prefix = /ipad/i.test(ua) ? 'iPadOS' : 'iOS';
    return ver ? `${prefix} ${ver}` : prefix;
  }
  if (/windows/i.test(ua) || platformHint.toLowerCase() === 'windows') {
    if (platformVer) {
      const major = parseInt(platformVer.split('.')[0] || '0', 10);
      if (Number.isFinite(major) && major >= 13) return 'Windows 11';
      if (Number.isFinite(major) && major >= 1) return 'Windows 10';
    }
    return 'Windows';
  }
  if (/cros/i.test(ua) || platformHint.toLowerCase() === 'chrome os') {
    return 'ChromeOS';
  }
  if (/macintosh|mac os/i.test(ua) || platformHint.toLowerCase() === 'macos') {
    return 'macOS';
  }
  if (/linux/i.test(ua) || platformHint.toLowerCase() === 'linux') {
    return 'Linux';
  }
  return platformHint || 'Sistem Tidak Dikenal';
}

export function parseDeviceDetails(params: {
  userAgent?: string | null;
  browserHeader?: string | null;
  allowedExamTokens?: string | null;
  hints?: ClientHintsInput;
}): ParsedDeviceDetails {
  const ua = String(params.userAgent || '').trim();
  const headerVal = String(params.browserHeader || '').trim();
  const hints = params.hints;
  const isStandalone = Boolean(hints?.isStandalone);

  const tokens = parseExamBrowserTokens(params.allowedExamTokens);
  const uaLower = ua.toLowerCase();
  const headerLower = headerVal.toLowerCase();
  const isExamBrowser = tokens.some(
    (t) => (uaLower && uaLower.includes(t.toLowerCase())) || (headerLower && headerLower.includes(t.toLowerCase()))
  );

  // Kategori perangkat
  let deviceCategory: DeviceCategory = 'Laptop / PC';
  if (/ipad|tablet|sm-t\d+|sm-x\d+/i.test(ua)) {
    deviceCategory = 'Tablet';
  } else if (
    /android|iphone|ipod|mobile/i.test(ua) ||
    hints?.mobile === true ||
    isExamBrowser
  ) {
    deviceCategory = 'HP';
  }

  const osName = parseOsName(ua, hints);

  // Browser / Aplikasi
  let browserName = 'Browser';
  if (isExamBrowser) {
    browserName = /iphone|ipad|ipod/i.test(ua)
      ? 'Exam Browser Sekolah (iOS)'
      : 'Exam Browser Sekolah (APK)';
  } else if (/edg\//i.test(ua)) {
    browserName = 'Microsoft Edge';
  } else if (/opr\//i.test(ua) || /opera/i.test(ua)) {
    browserName = 'Opera';
  } else if (/samsungbrowser/i.test(ua)) {
    browserName = 'Samsung Internet';
  } else if (/firefox|fxios/i.test(ua)) {
    browserName = 'Firefox';
  } else if (/chrome|crios/i.test(ua)) {
    browserName = isStandalone ? 'Chrome PWA (Layar Utama)' : 'Google Chrome';
  } else if (/safari/i.test(ua)) {
    browserName = isStandalone ? 'Safari PWA (Layar Utama)' : 'Safari';
  } else if (isStandalone) {
    browserName = 'PWA (Layar Utama)';
  }

  // Model & Merk
  const hintBrand = cleanStr(hints?.brand, 48);
  const hintModel = cleanStr(hints?.model, 64);
  const uaModel = extractAndroidModelFromUa(ua);
  const resolvedModel = hintModel || uaModel;

  let deviceBrand = hintBrand ? capitalizeBrand(hintBrand) : '';
  if (!deviceBrand) {
    deviceBrand = detectBrandFromText(`${resolvedModel} ${ua}`);
  }
  if (!deviceBrand) {
    if (osName.startsWith('Windows')) deviceBrand = 'PC / Laptop Windows';
    else if (osName.startsWith('Linux')) deviceBrand = 'PC / Laptop Linux';
    else if (osName.startsWith('ChromeOS')) deviceBrand = 'Chromebook';
    else if (osName.startsWith('Android')) deviceBrand = 'Android';
    else deviceBrand = 'Perangkat Lain';
  }

  let deviceModel = resolvedModel;
  if (!deviceModel) {
    if (/iphone/i.test(ua)) deviceModel = 'iPhone';
    else if (/ipad/i.test(ua)) deviceModel = 'iPad';
    else if (/macintosh|mac os/i.test(ua)) deviceModel = 'Mac / MacBook';
    else if (osName.startsWith('Windows')) deviceModel = `${osName} Desktop/Laptop`;
    else if (osName.startsWith('ChromeOS')) deviceModel = 'Chromebook';
    else if (osName.startsWith('Linux')) deviceModel = 'Linux Desktop/Laptop';
    else if (deviceCategory === 'HP') deviceModel = 'Smartphone (Model Disembunyikan Browser)';
    else deviceModel = osName;
  }

  return {
    deviceCategory,
    deviceBrand,
    deviceModel,
    osName,
    browserName,
    isExamBrowser,
    isStandalone,
  };
}

export function extractNetworkLocation(request: NextRequest): {
  ipAddress: string;
  networkCity: string;
} {
  const ipAddress = getClientIp(request);
  const rawCity = request.headers.get('x-vercel-ip-city') || '';
  const rawRegion = request.headers.get('x-vercel-ip-country-region') || '';
  const rawCountry = request.headers.get('x-vercel-ip-country') || '';

  const decodeSafe = (v: string) => {
    try {
      return decodeURIComponent(v).trim();
    } catch {
      return v.trim();
    }
  };

  const parts = [decodeSafe(rawCity), decodeSafe(rawRegion), decodeSafe(rawCountry)].filter(Boolean);
  return {
    ipAddress,
    networkCity: parts.join(', '),
  };
}

export function clampGeofenceRadiusMeters(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_GEOFENCE_RADIUS_M;
  return Math.min(MAX_GEOFENCE_RADIUS_M, Math.max(MIN_GEOFENCE_RADIUS_M, Math.round(num)));
}

export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function formatDistanceLabel(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '-';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2).replace('.', ',')} km`;
}

export function evaluateLocationGeofence(params: {
  latitude: number | null;
  longitude: number | null;
  isMockLocation?: boolean;
  permissionStatus?: LocationPermissionState;
  configMap: Record<string, string | undefined>;
}): GeofenceEvaluation {
  const enabled = String(params.configMap.exam_geofence_enabled || '').trim() === 'true';
  const mode: 'monitor' | 'block' =
    String(params.configMap.exam_geofence_mode || '').trim() === 'block' ? 'block' : 'monitor';
  const allowedRadiusMeters = clampGeofenceRadiusMeters(params.configMap.exam_geofence_radius_m);

  const schoolLat = Number(params.configMap.exam_school_lat);
  const schoolLng = Number(params.configMap.exam_school_lng);
  const hasSchoolCoords =
    Number.isFinite(schoolLat) &&
    Number.isFinite(schoolLng) &&
    Math.abs(schoolLat) <= 90 &&
    Math.abs(schoolLng) <= 180 &&
    !(schoolLat === 0 && schoolLng === 0);

  if (params.isMockLocation) {
    return {
      enabled,
      mode,
      status: 'mock_gps',
      distanceMeters: null,
      allowedRadiusMeters,
      blocked: enabled && mode === 'block',
      message: 'Fake GPS / Mock Location terdeteksi pada perangkat Anda. Matikan aplikasi lokasi palsu untuk mengikuti ujian.',
    };
  }

  if (params.permissionStatus === 'denied') {
    return {
      enabled,
      mode,
      status: 'permission_denied',
      distanceMeters: null,
      allowedRadiusMeters,
      blocked: enabled && mode === 'block',
      message: 'Izin lokasi GPS ditolak. Aktifkan GPS dan izinkan akses lokasi agar dapat mengikuti ujian.',
    };
  }

  if (
    params.latitude === null ||
    params.longitude === null ||
    !Number.isFinite(params.latitude) ||
    !Number.isFinite(params.longitude)
  ) {
    return {
      enabled,
      mode,
      status: hasSchoolCoords ? 'unavailable' : 'unconfigured',
      distanceMeters: null,
      allowedRadiusMeters,
      blocked: enabled && mode === 'block' && hasSchoolCoords,
      message: hasSchoolCoords
        ? 'Lokasi GPS perangkat belum terbaca. Pastikan GPS aktif dan tunggu beberapa saat lalu coba lagi.'
        : undefined,
    };
  }

  if (!hasSchoolCoords) {
    return {
      enabled,
      mode,
      status: 'unconfigured',
      distanceMeters: null,
      allowedRadiusMeters,
      blocked: false,
    };
  }

  const distanceMeters = calculateDistanceMeters(params.latitude, params.longitude, schoolLat, schoolLng);
  if (distanceMeters <= allowedRadiusMeters) {
    return {
      enabled,
      mode,
      status: 'in_school',
      distanceMeters,
      allowedRadiusMeters,
      blocked: false,
    };
  }

  return {
    enabled,
    mode,
    status: 'outside_school',
    distanceMeters,
    allowedRadiusMeters,
    blocked: enabled && mode === 'block',
    message: `Lokasi perangkat terdeteksi di luar radius sekolah (${formatDistanceLabel(distanceMeters)}, batas ${allowedRadiusMeters} m).`,
  };
}

// Cache reverse-geocode per grid ~110m (3 desimal) untuk menghindari rate-limit Nominatim pada 300+ user bersamaan.
const addressGridCache = new Map<string, { address: string; expiresAt: number }>();
const ADDRESS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let lastNominatimCallMs = 0;

function formatNominatimAddress(data: {
  display_name?: string;
  address?: Record<string, string | undefined>;
}): string {
  const addr = data?.address;
  if (addr) {
    const parts = [
      addr.road || addr.pedestrian || addr.residential,
      addr.village || addr.suburb || addr.hamlet || addr.neighbourhood,
      addr.city_district || addr.county || addr.town || addr.city,
      addr.state,
    ]
      .map((v) => String(v || '').trim())
      .filter(Boolean);
    const unique = Array.from(new Set(parts));
    if (unique.length > 0) return unique.join(', ').slice(0, 180);
  }
  return String(data?.display_name || '').trim().slice(0, 180);
}

export async function resolveReadableAddress(
  latitude: number | null,
  longitude: number | null,
  fallbackCity = ''
): Promise<string> {
  if (
    latitude === null ||
    longitude === null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return fallbackCity;
  }

  const gridKey = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const cached = addressGridCache.get(gridKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.address;
  }

  const now = Date.now();
  if (now - lastNominatimCallMs < 1100) {
    return fallbackCity;
  }
  lastNominatimCallMs = now;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(latitude)
    )}&lon=${encodeURIComponent(String(longitude))}&zoom=17&accept-language=id`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SIMUTU-UjianOnline/1.0 (School Exam Telemetry)',
      },
      cache: 'no-store',
    });
    clearTimeout(timer);

    if (!res.ok) return fallbackCity;
    const json = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const formatted = formatNominatimAddress(json) || fallbackCity;
    if (formatted) {
      if (addressGridCache.size > 500) addressGridCache.clear();
      addressGridCache.set(gridKey, {
        address: formatted,
        expiresAt: Date.now() + ADDRESS_CACHE_TTL_MS,
      });
    }
    return formatted;
  } catch {
    return fallbackCity;
  }
}
