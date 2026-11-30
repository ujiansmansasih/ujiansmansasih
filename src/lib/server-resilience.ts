// Koordinator ketahanan server (Adaptive Degraded Mode) untuk mengantisipasi lonjakan akses ujian serentak.
// Saat error/timeout DB meningkat, fitur non-kritis (seperti presence ping) otomatis ditunda sementara
// agar kapasitas server dan database diprioritaskan untuk jalur ujian siswa (soal, sync, submit).

const FAILURE_WINDOW_MS = 20_000;
const FAILURE_THRESHOLD = 4;
const DEGRADED_COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 60_000;

let recentFailureTimestamps: number[] = [];
let degradedUntilMs = 0;

function pruneOldFailures(now: number) {
  recentFailureTimestamps = recentFailureTimestamps.filter(
    (ts) => now - ts <= FAILURE_WINDOW_MS
  );
}

/**
 * Mengembalikan true jika server sedang berada dalam Mode Antisipasi (Degraded Mode).
 */
export function isDegradedMode(now = Date.now()): boolean {
  return now < degradedUntilMs;
}

/**
 * Mencatat kegagalan / overload database atau upstream.
 * Jika melewati ambang batas dalam jendela waktu singkat, Mode Antisipasi otomatis aktif.
 */
export function recordDbFailure(source: string, error?: unknown): void {
  const now = Date.now();
  pruneOldFailures(now);
  recentFailureTimestamps.push(now);

  const errMsg = String(error || '').toLowerCase();
  const isHardOverload =
    errMsg.includes('429') ||
    errMsg.includes('503') ||
    errMsg.includes('timeout') ||
    errMsg.includes('too many') ||
    errMsg.includes('pool');

  if (isHardOverload || recentFailureTimestamps.length >= FAILURE_THRESHOLD) {
    const extension = isHardOverload ? DEGRADED_COOLDOWN_MS : 20_000;
    const nextUntil = Math.min(now + MAX_COOLDOWN_MS, Math.max(degradedUntilMs, now) + extension);
    if (now >= degradedUntilMs) {
      console.warn(`[resilience] Entering Degraded Mode (${source}) for ${Math.round((nextUntil - now) / 1000)}s`);
    }
    degradedUntilMs = nextUntil;
  }
}

/**
 * Mencatat operasi database yang berhasil untuk membantu pemulihan bertahap.
 */
export function recordDbSuccess(): void {
  const now = Date.now();
  pruneOldFailures(now);
  if (recentFailureTimestamps.length > 0) {
    recentFailureTimestamps.shift();
  }
  if (now >= degradedUntilMs) {
    degradedUntilMs = 0;
  }
}

/**
 * Mengembalikan status ketahanan server saat ini untuk diagnostik.
 */
export function getResilienceStatus(): {
  degraded: boolean;
  cooldownRemainingMs: number;
  recentFailures: number;
} {
  const now = Date.now();
  pruneOldFailures(now);
  return {
    degraded: now < degradedUntilMs,
    cooldownRemainingMs: Math.max(0, degradedUntilMs - now),
    recentFailures: recentFailureTimestamps.length,
  };
}
