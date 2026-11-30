// src/lib/exam-pin.ts
// Generator PIN dinamis ujian (A-Z + 0-9) berbasis slot waktu 15 menit.

import { createHash, randomBytes } from 'crypto';

export const DYNAMIC_PIN_LENGTH = 6;
export const DYNAMIC_PIN_SLOT_MINUTES = 15;
export const INITIAL_PIN_WINDOW_MINUTES = DYNAMIC_PIN_SLOT_MINUTES;
const PIN_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const PIN_SLOT_MS = DYNAMIC_PIN_SLOT_MINUTES * 60 * 1000;
// Toleransi transisi 90 detik saat beralih dari Token Awal (menit ke-15) ke PIN Dinamis
// agar ratusan siswa yang sedang antre request login di menit 14:55-14:59 tidak gagal serentak.
const INITIAL_PIN_TRANSITION_GRACE_MS = 90 * 1000;

function cleanAlphaNum(value: unknown): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function normalizePinToken(value: unknown): string {
  return cleanAlphaNum(value).slice(0, DYNAMIC_PIN_LENGTH);
}

export function generatePinSeed(length: number = 12): string {
  const safeLength = Math.max(6, Math.floor(length));
  const bytes = randomBytes(safeLength);
  let out = '';
  for (let i = 0; i < safeLength; i++) {
    out += PIN_CHARSET[bytes[i] % PIN_CHARSET.length];
  }
  return out;
}

export function normalizePinSeed(value: unknown): string {
  const cleaned = cleanAlphaNum(value);
  if (cleaned) return cleaned;
  return generatePinSeed(12);
}

function resolveRuntimeSeed(seed: unknown, examId: unknown): string {
  const cleaned = cleanAlphaNum(seed);
  if (cleaned) return cleaned;
  const fallback = cleanAlphaNum(examId) || 'EXAMDEFAULT';
  return `SEED${fallback}`;
}

function resolveSlotByExamStart(
  now: Date,
  examStart: Date,
  slotOffset: number = 0
): number {
  const baseSlot = Math.floor((now.getTime() - examStart.getTime()) / PIN_SLOT_MS);
  return baseSlot + Math.floor(slotOffset);
}

function getHashBasedToken(base: string): string {
  const digest = createHash('sha256').update(base).digest();
  let token = '';
  for (let i = 0; i < DYNAMIC_PIN_LENGTH; i++) {
    token += PIN_CHARSET[digest[i] % PIN_CHARSET.length];
  }
  return token;
}

function getResolvedStartDate(rawStartDate: unknown): Date | null {
  if (!rawStartDate) return null;
  const parsed = new Date(String(rawStartDate));
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function getInitialExamPin(
  seed: unknown,
  examId: unknown
): string {
  const resolvedSeed = resolveRuntimeSeed(seed, examId);
  const normalized = normalizePinToken(resolvedSeed);
  if (normalized.length === DYNAMIC_PIN_LENGTH) return normalized;
  return getHashBasedToken(`${resolvedSeed}|${String(examId || '').toUpperCase()}|INITIAL`);
}

export function getPinSlot(now: Date = new Date(), slotOffset: number = 0): number {
  return Math.floor(now.getTime() / PIN_SLOT_MS) + Math.floor(slotOffset);
}

export function generateDynamicExamPin(
  seed: unknown,
  examId: unknown,
  now: Date = new Date(),
  slotOffset: number = 0,
  examStartDate?: unknown
): string {
  const resolvedExamId = String(examId || '').trim().toUpperCase();
  const resolvedSeed = resolveRuntimeSeed(seed, resolvedExamId);
  const startDate = getResolvedStartDate(examStartDate);
  const slot = startDate
    ? resolveSlotByExamStart(now, startDate, slotOffset)
    : getPinSlot(now, slotOffset);
  const base = `${resolvedSeed}|${resolvedExamId}|${slot}`;
  return getHashBasedToken(base);
}

export function getDynamicPinInfo(
  seed: unknown,
  examId: unknown,
  now: Date = new Date(),
  examStartDate?: unknown
) {
  const startDate = getResolvedStartDate(examStartDate);
  const initialToken = getInitialExamPin(seed, examId);
  if (!startDate) {
    const token = generateDynamicExamPin(seed, examId, now, 0);
    const nowMs = now.getTime();
    const slotStartMs = Math.floor(nowMs / PIN_SLOT_MS) * PIN_SLOT_MS;
    const slotEndMs = slotStartMs + PIN_SLOT_MS;
    const remainingSeconds = Math.max(0, Math.floor((slotEndMs - nowMs) / 1000));
    return {
      token,
      phase: 'dynamic' as const,
      initial_token: initialToken,
      slot_minutes: DYNAMIC_PIN_SLOT_MINUTES,
      expires_at: new Date(slotEndMs).toISOString(),
      remaining_seconds: remainingSeconds,
    };
  }

  const nowMs = now.getTime();
  const startMs = startDate.getTime();
  const firstSwitchMs = startMs + PIN_SLOT_MS;

  if (nowMs < firstSwitchMs) {
    const remainingSeconds = Math.max(0, Math.floor((firstSwitchMs - nowMs) / 1000));
    return {
      token: initialToken,
      phase: 'initial' as const,
      initial_token: initialToken,
      slot_minutes: DYNAMIC_PIN_SLOT_MINUTES,
      expires_at: new Date(firstSwitchMs).toISOString(),
      remaining_seconds: remainingSeconds,
    };
  }

  const runtimeSlot = Math.max(1, resolveSlotByExamStart(now, startDate, 0));
  const token = generateDynamicExamPin(seed, examId, now, 0, startDate.toISOString());
  const slotEndMs = startMs + (runtimeSlot + 1) * PIN_SLOT_MS;
  const remainingSeconds = Math.max(0, Math.floor((slotEndMs - nowMs) / 1000));

  return {
    token,
    phase: 'dynamic' as const,
    initial_token: initialToken,
    slot_minutes: DYNAMIC_PIN_SLOT_MINUTES,
    expires_at: new Date(slotEndMs).toISOString(),
    remaining_seconds: remainingSeconds,
  };
}

export function matchesDynamicExamPin(
  inputToken: unknown,
  seed: unknown,
  examId: unknown,
  now: Date = new Date(),
  graceSlots: number = 1,
  examStartDate?: unknown
): boolean {
  const token = normalizePinToken(inputToken);
  if (token.length !== DYNAMIC_PIN_LENGTH) return false;

  const startDate = getResolvedStartDate(examStartDate);
  const initialToken = getInitialExamPin(seed, examId);
  if (startDate) {
    const nowMs = now.getTime();
    const firstSwitchMs = startDate.getTime() + PIN_SLOT_MS;
    if (nowMs < firstSwitchMs) {
      return token === initialToken;
    }
  }

  const safeGrace = Math.max(0, Math.floor(graceSlots));
  if (startDate) {
    const nowMs = now.getTime();
    const firstSwitchMs = startDate.getTime() + PIN_SLOT_MS;
    if (safeGrace > 0 && nowMs >= firstSwitchMs && (nowMs - firstSwitchMs) <= INITIAL_PIN_TRANSITION_GRACE_MS) {
      if (token === initialToken) return true;
    }

    const currentSlot = Math.max(1, resolveSlotByExamStart(now, startDate, 0));
    for (let offset = 0; offset <= safeGrace; offset++) {
      const slotOffset = -offset;
      const expectedSlot = currentSlot + slotOffset;
      if (expectedSlot < 1) continue;
      const expected = generateDynamicExamPin(seed, examId, now, slotOffset, startDate.toISOString());
      if (token === expected) return true;
    }
    return false;
  }

  if (token === initialToken) return true;
  for (let offset = 0; offset <= safeGrace; offset++) {
    const expected = generateDynamicExamPin(seed, examId, now, -offset);
    if (token === expected) return true;
  }
  return false;
}
