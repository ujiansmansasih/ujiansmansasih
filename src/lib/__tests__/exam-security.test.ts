import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NextRequest } from 'next/server';
import { encodeExamLog } from '../exam-log';
import {
  evaluateExamIntegrityAnomaly,
  formatElapsedDuration,
  MAX_EXAM_VIOLATIONS,
  summarizeStudentExamLogs,
} from '../exam-security';
import { getClientIp, isIpAllowed } from '../ip-check';
import { isExamBrowserAllowed, parseExamBrowserTokens } from '../exam-browser';

describe('exam-security log summary & reset handling', () => {
  it('menghitung pelanggaran aktif hanya setelah MONITOR_RESET terakhir sambil menjaga total historis', () => {
    const logs = [
      {
        log_id: 'LOG-VIO-1',
        violation_count: 1,
        created_at: '2026-12-03T01:05:00.000Z',
        details: encodeExamLog({
          eventType: 'VIOLATION_TAB_SWITCH',
          at: '2026-12-03T01:05:00.000Z',
          message: 'Pindah tab ke-1',
        }),
      },
      {
        log_id: 'LOG-VIO-2',
        violation_count: 1,
        created_at: '2026-12-03T01:07:00.000Z',
        details: encodeExamLog({
          eventType: 'VIOLATION_OTHER',
          at: '2026-12-03T01:07:00.000Z',
          message: 'Copy',
        }),
      },
      {
        log_id: 'LOG-RESET-1',
        violation_count: 0,
        created_at: '2026-12-03T01:10:00.000Z',
        details: encodeExamLog({
          eventType: 'MONITOR_RESET',
          at: '2026-12-03T01:10:00.000Z',
          message: 'Reset pengawas',
        }),
      },
      {
        log_id: 'LOG-VIO-3',
        violation_count: 1,
        created_at: '2026-12-03T01:12:00.000Z',
        details: encodeExamLog({
          eventType: 'VIOLATION_TAB_SWITCH',
          at: '2026-12-03T01:12:00.000Z',
          message: 'Pindah tab setelah reset',
        }),
      },
    ];

    const summary = summarizeStudentExamLogs(logs);
    assert.equal(summary.activeViolationCount, 1);
    assert.equal(summary.totalViolationCount, 3);
    assert.equal(summary.resetCount, 1);
    assert.equal(summary.lastResetAt, '2026-12-03T01:10:00.000Z');
  });
});

describe('exam-security anomaly detection', () => {
  it('menandai nilai sempurna dengan waktu pengerjaan sangat singkat sebagai risiko tinggi', () => {
    const integrity = evaluateExamIntegrityAnomaly({
      startTime: '2026-12-03T01:00:00.000Z',
      submitTime: '2026-12-03T01:02:15.000Z',
      status: 'Completed',
      score: 100,
      durationMinutes: 60,
      totalQuestions: 40,
      logSummary: { activeViolationCount: 0, totalViolationCount: 0, resetCount: 0 },
    });

    assert.equal(integrity.elapsedSeconds, 135);
    assert.equal(integrity.elapsedLabel, '2m 15d');
    assert.equal(integrity.riskLevel, 'high');
    assert.ok(integrity.flags.some((f) => f.code === 'TOO_FAST_HIGH_SCORE'));
  });

  it('tidak menandai siswa yang menyelesaikan ujian dengan durasi wajar', () => {
    const integrity = evaluateExamIntegrityAnomaly({
      startTime: '2026-12-03T01:00:00.000Z',
      submitTime: '2026-12-03T01:42:00.000Z',
      status: 'Completed',
      score: 100,
      durationMinutes: 60,
      totalQuestions: 40,
      logSummary: { activeViolationCount: 0, totalViolationCount: 0, resetCount: 0 },
    });

    assert.equal(integrity.riskLevel, 'normal');
    assert.equal(integrity.flags.length, 0);
    assert.equal(formatElapsedDuration(integrity.elapsedSeconds), '42m');
  });

  it('menandai pelanggaran tercatat dan reset sesi pada siswa yang selesai', () => {
    const integrity = evaluateExamIntegrityAnomaly({
      startTime: '2026-12-03T01:00:00.000Z',
      submitTime: '2026-12-03T01:30:00.000Z',
      status: 'Completed',
      score: 90,
      durationMinutes: 60,
      totalQuestions: 40,
      logSummary: {
        activeViolationCount: MAX_EXAM_VIOLATIONS,
        totalViolationCount: MAX_EXAM_VIOLATIONS,
        resetCount: 1,
      },
    });

    assert.equal(integrity.riskLevel, 'high');
    assert.ok(integrity.flags.some((f) => f.code === 'VIOLATIONS_RECORDED'));
    assert.ok(integrity.flags.some((f) => f.code === 'SESSION_RESET_RECORDED'));
  });
});

describe('ip-check anti-spoofing', () => {
  it('memprioritaskan x-vercel-forwarded-for daripada header x-forwarded-for yang dapat dipalsukan', () => {
    const fakeReq = {
      headers: new Headers({
        'x-forwarded-for': '127.0.0.1',
        'x-vercel-forwarded-for': '203.0.113.50',
      }),
    } as unknown as NextRequest;

    assert.equal(getClientIp(fakeReq), '203.0.113.50');
  });

  it('menolak localhost saat allowLocalhost=false jika tidak ada di daftar whitelist', () => {
    assert.equal(isIpAllowed('127.0.0.1', '103.10.20.0/24', { allowLocalhost: false }), false);
    assert.equal(isIpAllowed('103.10.20.15', '103.10.20.0/24', { allowLocalhost: false }), true);
    assert.equal(isIpAllowed('127.0.0.1', '103.10.20.0/24', { allowLocalhost: true }), true);
  });
});

describe('exam-browser toggle & verification', () => {
  it('mengizinkan semua browser ketika saklar exam_browser_required = false', () => {
    const res = isExamBrowserAllowed({
      userAgent: 'Mozilla/5.0 Chrome/120.0',
      configMap: { exam_browser_required: 'false' },
    });
    assert.equal(res.allowed, true);
    assert.equal(res.mode, 'disabled');
  });

  it('menolak Chrome/Safari biasa ketika exam_browser_required = true dan mengizinkan token Exam Browser sekolah', () => {
    const cfg = {
      exam_browser_required: 'true',
      exam_browser_allowed_tokens: 'SIMUTU-ExamBrowser, SEB',
      exam_browser_allow_ios_pwa: 'true',
    };

    const blockedChrome = isExamBrowserAllowed({
      userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      configMap: cfg,
    });
    assert.equal(blockedChrome.allowed, false);
    assert.equal(blockedChrome.mode, 'blocked');

    const allowedApk = isExamBrowserAllowed({
      userAgent: 'Mozilla/5.0 (Linux; Android 13) SIMUTU-ExamBrowser/1.0',
      configMap: cfg,
    });
    assert.equal(allowedApk.allowed, true);
    assert.equal(allowedApk.mode, 'exam_browser');

    const allowedHeader = isExamBrowserAllowed({
      userAgent: 'CustomWebView/1.0',
      browserHeader: 'SIMUTU-ExamBrowser',
      configMap: cfg,
    });
    assert.equal(allowedHeader.allowed, true);
    assert.equal(allowedHeader.mode, 'exam_browser');

    const allowedIosPwa = isExamBrowserAllowed({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1',
      isStandalone: true,
      configMap: cfg,
    });
    assert.equal(allowedIosPwa.allowed, true);
    assert.equal(allowedIosPwa.mode, 'ios_pwa');

    const blockedAndroidPwa = isExamBrowserAllowed({
      userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120.0',
      isStandalone: true,
      configMap: cfg,
    });
    assert.equal(blockedAndroidPwa.allowed, false);
  });

  it('mem-parse daftar token dipisahkan koma atau baris baru dengan fallback default', () => {
    assert.deepEqual(parseExamBrowserTokens(''), ['SIMUTU-ExamBrowser']);
    assert.deepEqual(parseExamBrowserTokens('TokenA, TokenB\nTokenC'), ['TokenA', 'TokenB', 'TokenC']);
  });
});
