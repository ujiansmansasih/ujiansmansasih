type RateLimitOptions = {
  windowMs: number;
  max: number;
  prefix?: string;
};

type RateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

const buckets = new Map<string, number[]>();
let lastCleanupAt = 0;

function normalizePart(value: unknown): string {
  return String(value || '').trim().toLowerCase() || '-';
}

function cleanup(now: number, windowMs: number) {
  if (now - lastCleanupAt < 60000) return;
  lastCleanupAt = now;
  const cutoff = now - Math.max(windowMs, 300000);
  for (const [key, hits] of buckets.entries()) {
    const fresh = hits.filter((hit) => hit > cutoff);
    if (fresh.length === 0) buckets.delete(key);
    else buckets.set(key, fresh);
  }
}

export function userExamRateLimitKey(userID: unknown, examID: unknown): string {
  return `${normalizePart(userID)}:${normalizePart(examID)}`;
}

export function checkRateLimit(rawKey: string, options: RateLimitOptions): RateLimitResult {
  const now = Date.now();
  cleanup(now, options.windowMs);

  const key = `${options.prefix || 'default'}:${normalizePart(rawKey)}`;
  const windowStart = now - options.windowMs;
  const hits = (buckets.get(key) || []).filter((hit) => hit > windowStart);

  if (hits.length >= options.max) {
    buckets.set(key, hits);
    const oldestHit = hits[0] || now;
    const retryAfterMs = Math.max(1000, options.windowMs - (now - oldestHit));
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  hits.push(now);
  buckets.set(key, hits);
  return { allowed: true, retryAfterSeconds: 0 };
}
