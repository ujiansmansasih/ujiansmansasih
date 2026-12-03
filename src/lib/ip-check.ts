// src/lib/ip-check.ts
import { NextRequest } from 'next/server';

export function getClientIp(request: NextRequest): string {
  // Prioritaskan header yang ditimpa oleh platform/reverse proxy (Vercel / Cloudflare)
  // sebelum x-forwarded-for agar tidak mudah di-spoof melalui header klien.
  const vercelIp = request.headers.get('x-vercel-forwarded-for');
  if (vercelIp) {
    const first = vercelIp.split(',')[0].trim();
    if (first) return first;
  }
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0].trim();
    if (first) return first;
  }
  return '127.0.0.1';
}

function ipToNumber(ip: string): number | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) {
    return null;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isIpInCidr(ip: string, cidr: string): boolean {
  const [range, bitsStr] = cidr.split('/');
  const bits = parseInt(bitsStr, 10);
  if (isNaN(bits) || bits < 0 || bits > 32) return false;

  const ipNum = ipToNumber(ip);
  const rangeNum = ipToNumber(range);
  if (ipNum === null || rangeNum === null) return false;

  if (bits === 0) return true;
  const mask = ((0xFFFFFFFF << (32 - bits)) >>> 0);
  return (ipNum & mask) === (rangeNum & mask);
}

export function isIpAllowed(
  clientIp: string,
  allowedListRaw: string,
  options: { allowLocalhost?: boolean } = {}
): boolean {
  if (!allowedListRaw || !allowedListRaw.trim()) return true;

  const cleanClient = clientIp.replace(/^::ffff:/, '').trim();
  const allowLocalhost = options.allowLocalhost ?? (process.env.NODE_ENV !== 'production');
  if (allowLocalhost && (cleanClient === '127.0.0.1' || cleanClient === '::1')) {
    return true;
  }

  const entries = allowedListRaw
    .split(/[\n,;]+/)
    .map(e => e.trim())
    .filter(Boolean);

  if (entries.length === 0) return true;

  for (const entry of entries) {
    const cleanEntry = entry.replace(/^::ffff:/, '').trim();

    // Exact match
    if (cleanClient === cleanEntry) return true;

    // Wildcard match (e.g. 192.168.1.*)
    if (cleanEntry.includes('*')) {
      const regexPattern = '^' + cleanEntry.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$';
      if (new RegExp(regexPattern).test(cleanClient)) return true;
    }

    // CIDR match (e.g. 192.168.1.0/24 or 10.0.0.0/8)
    if (cleanEntry.includes('/')) {
      if (isIpInCidr(cleanClient, cleanEntry)) return true;
    }
  }

  return false;
}
