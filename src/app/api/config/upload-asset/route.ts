import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { isSuperAdminAccount } from '@/lib/role-access';
import { optimizeUploadedImage, type OptimizeProfile } from '@/lib/image-optimizer';
import { invalidateConfigCache } from '@/lib/exam-config-cache';

const BUCKET = 'exam-images';

type AssetType =
  | 'logo'
  | 'background'
  | 'favicon'
  | 'app_icon'
  | 'get_started_desktop'
  | 'get_started_mobile';

const ASSET_TO_CONFIG_KEY: Record<
  AssetType,
  | 'app_logo'
  | 'app_background'
  | 'app_favicon'
  | 'app_icon'
  | 'get_started_bg_desktop'
  | 'get_started_bg_mobile'
> = {
  logo: 'app_logo',
  background: 'app_background',
  favicon: 'app_favicon',
  app_icon: 'app_icon',
  get_started_desktop: 'get_started_bg_desktop',
  get_started_mobile: 'get_started_bg_mobile',
};

const ASSET_TO_PROFILE: Record<AssetType, OptimizeProfile> = {
  logo: 'logo',
  background: 'background',
  favicon: 'favicon',
  app_icon: 'logo',
  get_started_desktop: 'background',
  get_started_mobile: 'background',
};

function getAssetType(raw: FormDataEntryValue | null): AssetType | null {
  const v = String(raw || '').trim().toLowerCase();
  if (
    v === 'logo' ||
    v === 'background' ||
    v === 'favicon' ||
    v === 'app_icon' ||
    v === 'get_started_desktop' ||
    v === 'get_started_mobile'
  ) {
    return v as AssetType;
  }
  return null;
}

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

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const adminID = pickFormValue(formData, ['adminID', 'userID', 'userId', 'user_id']);
    const token = pickFormValue(formData, ['token', 'session_token', 'sessionToken']);
    const file = formData.get('file') as File | null;
    const assetType = getAssetType(formData.get('assetType'));

    if (!assetType) {
      return NextResponse.json({ success: false, message: 'Tipe aset tidak valid.' }, { status: 400 });
    }

    if (!adminID || !token) {
      return NextResponse.json(
        { success: false, message: 'Sesi tidak valid. Silakan login ulang.' },
        { status: 401 }
      );
    }

    const user = await verifySessionUser(adminID, token, {
      requiredRole: 'Admin',
      requireActive: true,
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    // Hanya Super Admin yang dapat mengunggah aset sistem
    if (!isSuperAdminAccount(user.role, user.user_id)) {
      return NextResponse.json({
        success: false,
        message: 'Akses ditolak. Hanya Super Admin yang berhak mengunggah aset sistem.',
      }, { status: 403 });
    }

    if (!file) {
      return NextResponse.json({ success: false, message: 'File tidak ditemukan.' }, { status: 400 });
    }

    const optimized = await optimizeUploadedImage(file, ASSET_TO_PROFILE[assetType]);
    if (!optimized.ok) {
      return NextResponse.json({ success: false, message: optimized.message }, { status: optimized.status });
    }

    const filename = `${assetType}-${Date.now()}-${Math.floor(Math.random() * 9999)}.${optimized.extension}`;
    const path = `app-assets/${filename}`;

    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, optimized.buffer, {
        contentType: optimized.contentType,
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json({ success: false, message: 'Gagal upload: ' + uploadErr.message }, { status: 500 });
    }

    const { data: urlData } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
    const configKey = ASSET_TO_CONFIG_KEY[assetType];

    const { data: oldCfg } = await supabaseAdmin
      .from('config')
      .select('value')
      .eq('key', configKey)
      .maybeSingle();

    await supabaseAdmin
      .from('config')
      .upsert({ key: configKey, value: urlData.publicUrl }, { onConflict: 'key' });
    invalidateConfigCache();

    const oldPath = extractStoragePathFromPublicUrl(oldCfg?.value);
    if (oldPath && oldPath.startsWith('app-assets/') && oldPath !== path) {
      await supabaseAdmin.storage.from(BUCKET).remove([oldPath]);
    }

    return NextResponse.json({
      success: true,
      assetType,
      key: configKey,
      url: urlData.publicUrl,
      path,
      info: optimized.info,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}
