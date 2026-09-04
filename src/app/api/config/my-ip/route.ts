// src/app/api/config/my-ip/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/ip-check';

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  return NextResponse.json({ ip });
}
