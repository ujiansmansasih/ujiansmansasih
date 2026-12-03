import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT_PREFIX = 'scrypt$';
const SALT_BYTES = 16;
const KEY_LENGTH = 64;

export function isPasswordHash(stored: unknown): boolean {
  if (typeof stored !== 'string') return false;
  const parts = stored.trim().split('$');
  return parts.length === 3 && parts[0] === 'scrypt' && parts[1].length >= 16 && parts[2].length >= 32;
}

export function hashPassword(plainPassword: string): string {
  const clean = String(plainPassword || '').trim();
  if (!clean) return '';
  if (isPasswordHash(clean)) return clean;

  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const derivedHex = scryptSync(clean, saltHex, KEY_LENGTH).toString('hex');
  return `${SCRYPT_PREFIX}${saltHex}$${derivedHex}`;
}

export function verifyPassword(inputPlain: unknown, storedValue: unknown): boolean {
  const inputClean = String(inputPlain ?? '').trim();
  const storedClean = String(storedValue ?? '').trim();
  if (!inputClean || !storedClean) return false;

  if (isPasswordHash(storedClean)) {
    const [, saltHex, storedHex] = storedClean.split('$');
    if (!saltHex || !storedHex) return false;
    try {
      const expected = Buffer.from(storedHex, 'hex');
      const actual = scryptSync(inputClean, saltHex, expected.length);
      if (actual.length !== expected.length) return false;
      return timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  // Kompatibilitas akun legacy plaintext tanpa migrasi database paksa.
  const inputBuf = Buffer.from(inputClean, 'utf8');
  const storedBuf = Buffer.from(storedClean, 'utf8');
  if (inputBuf.length !== storedBuf.length) return false;
  return timingSafeEqual(inputBuf, storedBuf);
}
