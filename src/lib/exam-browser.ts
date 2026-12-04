// src/lib/exam-browser.ts
// Helper token & deteksi pasif Exam Browser untuk informasi telemetri perangkat.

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
