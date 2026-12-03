import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { isKepalaSekolahRole, isSuperAdminAccount } from '@/lib/role-access';
import { optimizeUploadedImage } from '@/lib/image-optimizer';
import { invalidateConfigCache } from '@/lib/exam-config-cache';
import {
  KEPSEK_MESSAGES_CONFIG_KEY,
  parseKepsekMessagesConfig,
  serializeKepsekMessagesConfig,
} from '@/lib/kepsek-message';

const BUCKET = 'exam-images';
const PHOTO_PREFIX = 'app-assets/kepsek-avatar-';

function extractStoragePathFromPublicUrl(publicUrl: string | undefined): string | null {
  if (!publicUrl) return null;
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  const path = publicUrl.slice(idx + marker.length).trim();
  if (!path) return null;
  return decodeURIComponent(path);
}

function pickFormValue(formData: FormData, candidates: string[]): string {
  for (const key of candidates) {
    const value = formData.get(key);
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

async function authorizeKepsekOrSuperAdmin(userID: string, token: string) {
  if (!userID || !token) return null;
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  if (!user) return null;
  if (!isKepalaSekolahRole(user.role) && !isSuperAdminAccount(user.role, user.user_id)) {
    return null;
  }
  return user;
}

async function readStoredConfigRaw(): Promise<string> {
  const { data } = await supabaseAdmin
    .from('config')
    .select('value')
    .eq('key', KEPSEK_MESSAGES_CONFIG_KEY)
    .maybeSingle();
  return String(data?.value || '');
}

async function writeStoredConfig(serialized: string) {
  const { error } = await supabaseAdmin
    .from('config')
    .upsert({ key: KEPSEK_MESSAGES_CONFIG_KEY, value: serialized }, { onConflict: 'key' });
  if (error) {
    throw new Error(error.message);
  }
  invalidateConfigCache();
  try {
    revalidatePath('/');
  } catch {
    // Abaikan jika dipanggil di luar konteks request Next.js
  }
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const credsFromReq = extractRequestCredentials(req);
    const userID = credsFromReq.userID || pickFormValue(formData, ['userID', 'adminID', 'userId', 'user_id']);
    const token = credsFromReq.token || pickFormValue(formData, ['token', 'session_token', 'sessionToken']);
    const file = formData.get('file') as File | null;

    if (!userID || !token) {
      return NextResponse.json(
        { success: false, message: 'Sesi tidak valid. Silakan login ulang.' },
        { status: 401 }
      );
    }

    const actor = await authorizeKepsekOrSuperAdmin(userID, token);
    if (!actor) {
      return NextResponse.json(
        { success: false, message: 'Akses ditolak. Khusus Kepala Sekolah atau Super Admin.' },
        { status: 403 }
      );
    }

    if (!file) {
      return NextResponse.json({ success: false, message: 'File foto tidak ditemukan.' }, { status: 400 });
    }

    const optimized = await optimizeUploadedImage(file, 'avatar');
    if (!optimized.ok) {
      return NextResponse.json({ success: false, message: optimized.message }, { status: optimized.status });
    }

    const filename = `kepsek-avatar-${Date.now()}-${Math.floor(Math.random() * 9999)}.${optimized.extension}`;
    const path = `app-assets/${filename}`;

    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, optimized.buffer, {
        contentType: optimized.contentType,
        cacheControl: '31536000',
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json({ success: false, message: 'Gagal upload foto: ' + uploadErr.message }, { status: 500 });
    }

    const { data: urlData } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
    const currentRaw = await readStoredConfigRaw();
    const currentCfg = parseKepsekMessagesConfig(currentRaw);
    const oldPhotoUrl = currentCfg.photoUrl;

    const updatedCfg = {
      ...currentCfg,
      photoMode: 'real' as const,
      photoUrl: urlData.publicUrl,
    };
    await writeStoredConfig(serializeKepsekMessagesConfig(updatedCfg));

    const oldPath = extractStoragePathFromPublicUrl(oldPhotoUrl);
    if (oldPath && oldPath.startsWith(PHOTO_PREFIX) && oldPath !== path) {
      await supabaseAdmin.storage.from(BUCKET).remove([oldPath]);
    }

    return NextResponse.json({
      success: true,
      url: urlData.publicUrl,
      info: optimized.info,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userID, token } = extractRequestCredentials(req);
    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' }, { status: 401 });
    }

    const actor = await authorizeKepsekOrSuperAdmin(userID, token);
    if (!actor) {
      return NextResponse.json(
        { success: false, message: 'Akses ditolak. Khusus Kepala Sekolah atau Super Admin.' },
        { status: 403 }
      );
    }

    const currentRaw = await readStoredConfigRaw();
    const currentCfg = parseKepsekMessagesConfig(currentRaw);
    const oldPath = extractStoragePathFromPublicUrl(currentCfg.photoUrl);

    await writeStoredConfig(
      serializeKepsekMessagesConfig({
        ...currentCfg,
        photoMode: 'avatar',
        photoUrl: '',
      })
    );

    if (oldPath && oldPath.startsWith(PHOTO_PREFIX)) {
      await supabaseAdmin.storage.from(BUCKET).remove([oldPath]);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}
