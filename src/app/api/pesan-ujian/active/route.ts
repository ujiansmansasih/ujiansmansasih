import { NextRequest, NextResponse } from 'next/server';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import {
  parseKepsekMessagesConfig,
  resolveActiveKepsekMessagesForViewer,
} from '@/lib/kepsek-message';

export async function GET(request: NextRequest) {
  try {
    const { userID, token } = extractRequestCredentials(request);
    const cfgMap = await getCachedConfigMap();
    const parsedConfig = parseKepsekMessagesConfig(cfgMap);

    if (userID && token) {
      const user = await verifySessionUser(userID, token, { requireActive: true });
      if (!user) {
        return NextResponse.json({ success: false, messages: [] }, { status: 401 });
      }
      const messages = resolveActiveKepsekMessagesForViewer(parsedConfig, {
        role: user.role,
        userId: user.user_id,
      });
      return NextResponse.json(
        { success: true, messages },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const messages = resolveActiveKepsekMessagesForViewer(parsedConfig, null);
    return NextResponse.json(
      { success: true, messages },
      { headers: { 'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=30' } }
    );
  } catch {
    return NextResponse.json({ success: false, messages: [] }, { status: 500 });
  }
}
