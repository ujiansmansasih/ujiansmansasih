// src/lib/exam-browser.ts
// Verifikasi akses Exam Browser khusus milik sekolah (Android APK / iOS Xcode / SEB)
// dengan saklar ON/OFF di Pengaturan Super Admin.

export const DEFAULT_EXAM_BROWSER_TOKENS = 'SIMUTU-ExamBrowser';
export const EXAM_BROWSER_HEADER_NAME = 'x-simutu-exam-browser';
export const EXAM_STANDALONE_HEADER_NAME = 'x-exam-standalone';

export function parseExamBrowserTokens(raw: unknown): string[] {
  const text = String(raw ?? '').trim();
  const source = text || DEFAULT_EXAM_BROWSER_TOKENS;
  const parsed = source
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [DEFAULT_EXAM_BROWSER_TOKENS];
}

export function isIosDeviceUserAgent(userAgent: unknown): boolean {
  const ua = String(userAgent ?? '');
  return /(iphone|ipad|ipod)/i.test(ua);
}

export interface ExamBrowserCheckResult {
  allowed: boolean;
  mode: 'disabled' | 'exam_browser' | 'ios_pwa' | 'blocked';
  message?: string;
}

export function isExamBrowserAllowed(params: {
  userAgent?: string | null;
  browserHeader?: string | null;
  isStandalone?: boolean;
  configMap: Record<string, string | undefined>;
}): ExamBrowserCheckResult {
  const required = String(params.configMap.exam_browser_required || '').trim() === 'true';
  if (!required) {
    return { allowed: true, mode: 'disabled' };
  }

  const ua = String(params.userAgent || '').trim();
  const headerVal = String(params.browserHeader || '').trim();
  const allowedTokens = parseExamBrowserTokens(params.configMap.exam_browser_allowed_tokens);

  const uaLower = ua.toLowerCase();
  const headerLower = headerVal.toLowerCase();

  for (const token of allowedTokens) {
    const tokenLower = token.toLowerCase();
    if (!tokenLower) continue;
    if ((uaLower && uaLower.includes(tokenLower)) || (headerLower && headerLower.includes(tokenLower))) {
      return { allowed: true, mode: 'exam_browser' };
    }
  }

  const allowIosPwa = String(params.configMap.exam_browser_allow_ios_pwa ?? 'true').trim() !== 'false';
  if (allowIosPwa && Boolean(params.isStandalone) && isIosDeviceUserAgent(ua)) {
    return { allowed: true, mode: 'ios_pwa' };
  }

  return {
    allowed: false,
    mode: 'blocked',
    message:
      'Akses ujian dikunci: Wajib menggunakan Aplikasi Exam Browser khusus sekolah (bukan browser biasa). ' +
      'Silakan buka ujian melalui aplikasi Exam Browser yang dibagikan sekolah.',
  };
}
