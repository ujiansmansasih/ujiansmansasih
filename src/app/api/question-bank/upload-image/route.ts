// src/app/api/question-bank/upload-image/route.ts
// Upload + optimasi gambar soal ke Supabase Storage bucket: exam-images

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { optimizeUploadedImage } from '@/lib/image-optimizer';

const BUCKET = 'exam-images';

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const userID = formData.get('userID') as string;
    const token = formData.get('token') as string;
    const file = formData.get('file') as File;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    const optimized = await optimizeUploadedImage(file);
    if (!optimized.ok) {
      return NextResponse.json({ success: false, message: optimized.message }, { status: optimized.status });
    }

    const filename = `soal-${Date.now()}-${Math.floor(Math.random() * 9999)}.${optimized.extension}`;
    const path = `questions/${filename}`;

    const { error } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, optimized.buffer, {
        contentType: optimized.contentType,
        cacheControl: '31536000',
        upsert: false,
      });

    if (error) {
      console.error('[upload-image]', error);
      return NextResponse.json({ success: false, message: 'Gagal upload: ' + error.message }, { status: 500 });
    }

    const { data: urlData } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);

    return NextResponse.json({
      success: true,
      url: urlData.publicUrl,
      path,
      info: { ...optimized.info, format: optimized.extension },
    });
  } catch (err) {
    console.error('[upload-image]', err);
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}
