#!/usr/bin/env node
/**
 * Load test alur ujian siswa:
 * login -> get questions -> sync x N -> submit
 *
 * Usage:
 * node scripts/load-test-exam.mjs --base-url http://localhost:3000 --users-file ./scripts/load-test-users.json --pin 12345
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function argValue(name, fallback = '') {
  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return fallback;
  const next = process.argv[idx + 1];
  if (!next || next.startsWith('--')) return 'true';
  return next;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function asInt(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.floor(n));
}

function asNumber(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return n;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * p;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sorted[lower];
  const weight = pos - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function summarizeMs(samples) {
  if (!samples.length) {
    return { count: 0, avg: 0, min: 0, max: 0, p50: 0, p95: 0, p99: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, n) => acc + n, 0);
  return {
    count: sorted.length,
    avg: sum / sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
  };
}

function stripHtml(raw) {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAnswers(questions) {
  const answers = {};
  for (const q of questions || []) {
    const qid = String(q.question_id || '');
    if (!qid) continue;

    const type = String(q.type || '').trim();
    const opts = Array.isArray(q.options) ? q.options : [];

    if (type === 'PG') {
      if (opts.length > 0) answers[qid] = String(opts[0]);
      continue;
    }

    if (type === 'PG_KOMPLEKS') {
      const pick = opts.slice(0, Math.min(2, opts.length)).map((x) => String(x));
      if (pick.length > 0) answers[qid] = pick;
      continue;
    }

    if (type === 'BS') {
      const obj = {};
      for (let i = 0; i < opts.length; i++) obj[String(i)] = 'Benar';
      answers[qid] = obj;
      continue;
    }

    if (type === 'JODOH') {
      const obj = {};
      for (const pair of opts) {
        const qText = stripHtml(pair?.q);
        const aText = String(pair?.a || '');
        if (qText) obj[qText] = aText;
      }
      answers[qid] = obj;
      continue;
    }

    if (type === 'Esai') {
      answers[qid] = 'Jawaban simulasi load test.';
      continue;
    }
  }
  return answers;
}

async function requestJson(url, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return {
      ok: res.ok,
      status: res.status,
      durationMs: performance.now() - start,
      data,
      rawText: text,
    };
  } finally {
    clearTimeout(timer);
  }
}

function createStepMetrics() {
  return {
    count: 0,
    ok: 0,
    fail: 0,
    durationsMs: [],
  };
}

function fmtMs(n) {
  return `${n.toFixed(1)}ms`;
}

function printHelp() {
  console.log(`Load Test Ujian

Required:
  --pin <PIN_UJIAN>
  --users-file <path-json-akun>

Optional:
  --base-url <url>           default: http://localhost:3000
  --ramp-seconds <int>       default: 45
  --sync-iterations <int>    default: 3
  --sync-interval-ms <int>   default: 4000
  --timeout-ms <int>         default: 15000
  --no-submit                hanya login + questions + sync
  --help

Format users-file (JSON array):
[
  { "userId": "SIS001", "password": "siswa123456" }
]
`);
}

async function main() {
  if (hasFlag('help')) {
    printHelp();
    process.exit(0);
  }

  const baseUrl = String(argValue('base-url', 'http://localhost:3000')).replace(/\/+$/, '');
  const usersFile = path.resolve(String(argValue('users-file', './scripts/load-test-users.json')));
  const pin = String(argValue('pin', '')).trim();
  const rampSeconds = asInt(argValue('ramp-seconds', '45'), 45);
  const syncIterations = asInt(argValue('sync-iterations', '3'), 3);
  const syncIntervalMs = asInt(argValue('sync-interval-ms', '4000'), 4000);
  const timeoutMs = asInt(argValue('timeout-ms', '15000'), 15000);
  const doSubmit = !hasFlag('no-submit');

  if (!pin) {
    console.error('Error: --pin wajib diisi.');
    process.exit(1);
  }

  let usersRaw = '[]';
  try {
    usersRaw = await fs.readFile(usersFile, 'utf8');
  } catch (err) {
    console.error(`Error membaca users-file: ${usersFile}`);
    console.error(String(err));
    process.exit(1);
  }

  let users = [];
  try {
    const parsed = JSON.parse(usersRaw);
    users = Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error(`Error parse JSON users-file: ${usersFile}`);
    console.error(String(err));
    process.exit(1);
  }

  users = users
    .map((u) => ({ userId: String(u?.userId || '').trim(), password: String(u?.password || '').trim() }))
    .filter((u) => u.userId && u.password);

  if (!users.length) {
    console.error('Error: users-file kosong / tidak valid.');
    process.exit(1);
  }

  const stepMetrics = {
    login: createStepMetrics(),
    questions: createStepMetrics(),
    sync: createStepMetrics(),
    submit: createStepMetrics(),
  };
  const failures = [];
  let requestCount = 0;

  const recordStep = (name, ok, durationMs) => {
    const m = stepMetrics[name];
    m.count += 1;
    if (ok) m.ok += 1;
    else m.fail += 1;
    m.durationsMs.push(durationMs);
    requestCount += 1;
  };

  const runStudent = async (student, index) => {
    const startDelayMs = users.length > 1
      ? Math.round((index / (users.length - 1)) * rampSeconds * 1000)
      : 0;
    if (startDelayMs > 0) await sleep(startDelayMs);

    let loginData = null;
    let examID = '';
    let userID = student.userId;
    let token = '';
    let answers = {};

    // LOGIN
    {
      const res = await requestJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: student.userId,
          password: student.password,
          pin,
          isAdminLogin: false,
        }),
      }, timeoutMs);
      const ok = Boolean(res.data?.success && res.data?.token && res.data?.examData?.id && !res.data?.viewResultsOnly);
      recordStep('login', ok, res.durationMs);
      if (!ok) {
        throw new Error(`login gagal (${student.userId}) status=${res.status} message=${String(res.data?.message || res.rawText || '-')}`);
      }
      loginData = res.data;
      examID = String(loginData.examData.id);
      userID = String(loginData.userID || student.userId);
      token = String(loginData.token);
    }

    // QUESTIONS
    {
      const qsUrl = `${baseUrl}/api/exams/questions?examID=${encodeURIComponent(examID)}&userID=${encodeURIComponent(userID)}&token=${encodeURIComponent(token)}`;
      const res = await requestJson(qsUrl, { method: 'GET' }, timeoutMs);
      const ok = Boolean(res.ok && !res.data?.error && Array.isArray(res.data?.questions));
      recordStep('questions', ok, res.durationMs);
      if (!ok) {
        throw new Error(`questions gagal (${student.userId}) status=${res.status} error=${String(res.data?.error || res.rawText || '-')}`);
      }
      answers = buildAnswers(res.data.questions || []);
    }

    // SYNC
    for (let i = 0; i < syncIterations; i++) {
      const res = await requestJson(`${baseUrl}/api/responses/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID,
          examID,
          token,
          answers,
          violationCount: 0,
        }),
      }, timeoutMs);
      const statusText = String(res.data?.status || '');
      const ok = Boolean(res.ok && (statusText === 'success' || statusText === 'expired'));
      recordStep('sync', ok, res.durationMs);
      if (!ok) {
        throw new Error(`sync gagal (${student.userId}) status=${res.status} message=${String(res.data?.message || res.rawText || '-')}`);
      }
      if (statusText === 'expired' || res.data?.forceSubmit === true) {
        return;
      }
      if (i < syncIterations - 1 && syncIntervalMs > 0) await sleep(syncIntervalMs);
    }

    // SUBMIT
    if (doSubmit) {
      const res = await requestJson(`${baseUrl}/api/responses/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID,
          examID,
          token,
          answers,
          customStatus: 'Completed',
        }),
      }, timeoutMs);
      const ok = Boolean(res.ok && res.data?.success === true);
      recordStep('submit', ok, res.durationMs);
      if (!ok) {
        throw new Error(`submit gagal (${student.userId}) status=${res.status} message=${String(res.data?.message || res.rawText || '-')}`);
      }
    }
  };

  console.log('=== LOAD TEST UJIAN ===');
  console.log(`Base URL          : ${baseUrl}`);
  console.log(`Users             : ${users.length}`);
  console.log(`Ramp              : ${rampSeconds}s`);
  console.log(`Sync iterations   : ${syncIterations}`);
  console.log(`Sync interval     : ${syncIntervalMs}ms`);
  console.log(`Submit            : ${doSubmit ? 'yes' : 'no'}`);
  console.log(`Timeout/request   : ${timeoutMs}ms`);
  console.log('');

  const startedAt = performance.now();

  const jobs = users.map((student, i) => (async () => {
    try {
      await runStudent(student, i);
      if ((i + 1) % 25 === 0 || i + 1 === users.length) {
        console.log(`Progress: ${i + 1}/${users.length} user selesai diproses`);
      }
      return { ok: true };
    } catch (err) {
      failures.push({ userId: student.userId, error: String(err) });
      return { ok: false };
    }
  })());

  const settled = await Promise.all(jobs);
  const endedAt = performance.now();
  const totalSec = (endedAt - startedAt) / 1000;

  const successUsers = settled.filter((x) => x.ok).length;
  const failedUsers = settled.length - successUsers;

  console.log('');
  console.log('=== SUMMARY USER ===');
  console.log(`Success users     : ${successUsers}`);
  console.log(`Failed users      : ${failedUsers}`);
  console.log(`Total duration    : ${totalSec.toFixed(1)}s`);
  console.log(`Total requests    : ${requestCount}`);
  console.log(`Req/sec (avg)     : ${(requestCount / Math.max(1, totalSec)).toFixed(2)}`);
  console.log('');

  console.log('=== SUMMARY STEP ===');
  for (const [step, m] of Object.entries(stepMetrics)) {
    const s = summarizeMs(m.durationsMs);
    const successRate = m.count > 0 ? (m.ok / m.count) * 100 : 0;
    console.log(
      `${step.padEnd(10)} count=${String(m.count).padStart(4)} ok=${String(m.ok).padStart(4)} fail=${String(m.fail).padStart(4)} ` +
      `success=${successRate.toFixed(1)}% avg=${fmtMs(s.avg)} p95=${fmtMs(s.p95)} p99=${fmtMs(s.p99)} max=${fmtMs(s.max)}`
    );
  }

  if (failures.length > 0) {
    console.log('');
    console.log('=== SAMPLE FAILURES (max 20) ===');
    for (const f of failures.slice(0, 20)) {
      console.log(`- ${f.userId}: ${f.error}`);
    }
  }

  // Exit non-zero jika ada error user agar CI / operator mudah membaca status.
  if (failedUsers > 0) {
    process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(String(err));
  process.exit(1);
});
