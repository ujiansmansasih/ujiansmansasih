// src/lib/exam-pin.ts
// Generator PIN dinamis ujian (A-Z + 0-9) berbasis slot waktu 15 menit.

import { createHash, randomBytes } from 'crypto';

export const DYNAMIC_PIN_LENGTH = 6;
export const DYNAMIC_PIN_SLOT_MINUTES = 15;
const PIN_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const PIN_SLOT_MS = DYNAMIC_PIN_SLOT_MINUTES * 60 * 1000;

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

export function getPinSlot(now: Date = new Date(), slotOffset: number = 0): number {
  return Math.floor(now.getTime() / PIN_SLOT_MS) + Math.floor(slotOffset);
}

export function generateDynamicExamPin(
  seed: unknown,
  examId: unknown,
  now: Date = new Date(),
  slotOffset: number = 0
): string {
  const resolvedExamId = String(examId || '').trim().toUpperCase();
  const resolvedSeed = resolveRuntimeSeed(seed, resolvedExamId);
  const slot = getPinSlot(now, slotOffset);
  const base = `${resolvedSeed}|${resolvedExamId}|${slot}`;
  const digest = createHash('sha256').update(base).digest();

  let token = '';
  for (let i = 0; i < DYNAMIC_PIN_LENGTH; i++) {
    token += PIN_CHARSET[digest[i] % PIN_CHARSET.length];
  }
  return token;
}

export function getDynamicPinInfo(
  seed: unknown,
  examId: unknown,
  now: Date = new Date()
) {
  const token = generateDynamicExamPin(seed, examId, now, 0);
  const nowMs = now.getTime();
  const slotStartMs = Math.floor(nowMs / PIN_SLOT_MS) * PIN_SLOT_MS;
  const slotEndMs = slotStartMs + PIN_SLOT_MS;
  const remainingSeconds = Math.max(0, Math.floor((slotEndMs - nowMs) / 1000));

  return {
    token,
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
  graceSlots: number = 1
): boolean {
  const token = normalizePinToken(inputToken);
  if (token.length !== DYNAMIC_PIN_LENGTH) return false;

  const safeGrace = Math.max(0, Math.floor(graceSlots));
  for (let offset = 0; offset <= safeGrace; offset++) {
    const expected = generateDynamicExamPin(seed, examId, now, -offset);
    if (token === expected) return true;
  }
  return false;
}
