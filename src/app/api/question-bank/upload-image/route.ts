// src/app/api/question-bank/upload-image/route.ts
// Upload + kompres gambar soal ke Supabase Storage bucket: exam-images
// Kompresi ~75% dari ukuran asli menggunakan sharp
// Target: mobile-friendly, max 800px lebar, quality 75%

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import sharp from 'sharp';

const BUCKET      = 'exam-images';
const MAX_WIDTH   = 800;   // px — cukup untuk mobile
const QUALITY     = 75;    // % kualitas output WebP
const MAX_SIZE_MB = 5;

async function verifySession(userID: string, token: string) {
  if (!userID || !token) return null;
  const { data: users } = await supabaseAdmin
    .from('users').select('role, session_token, is_active')
    .eq('user_id', userID).limit(1);
  if (!users?.length) return null;
  const u = users[0];
  if (u.session_token !== token || !u.is_active || u.role === 'Siswa') return null;
  return u.role as string;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const userID   = formData.get('userID') as string;
    const token    = formData.get('token')  as string;
    const file     = formData.get('file')   as File;

    const role = await verifySession(userID, token);
    if (!role) return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    if (!file) return NextResponse.json({ success: false, message: 'File tidak ditemukan.' }, { status: 400 });

    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowed.includes(file.type)) {
      return NextResponse.json({ success: false, message: 'Hanya JPG, PNG, GIF, WEBP yang diizinkan.' }, { status: 400 });
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      return NextResponse.json({ success: false, message: `Ukuran file maksimal ${MAX_SIZE_MB} MB.` }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const inputBuffer = Buffer.from(arrayBuffer);
    const originalKB  = Math.round(file.size / 1024);

    // ── Kompres dengan sharp ──
    // GIF tetap GIF agar animasi tidak rusak
    // Semua format lain → WebP (lebih kecil, kualitas setara)
    let compressed:  Buffer;
    let outputExt:   string;
    let contentType: string;

    if (file.type === 'image/gif') {
      compressed = await sharp(inputBuffer, { animated: true })
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .gif()
        .toBuffer();
      outputExt   = 'gif';
      contentType = 'image/gif';
    } else {
      compressed = await sharp(inputBuffer)
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .webp({ quality: QUALITY })
        .toBuffer();
      outputExt   = 'webp';
      contentType = 'image/webp';
    }

    const compressedKB = Math.round(compressed.length / 1024);
    const savingPct    = Math.round((1 - compressed.length / file.size) * 100);

    // ── Upload ke Supabase Storage ──
    const filename = `soal-${Date.now()}-${Math.floor(Math.random() * 9999)}.${outputExt}`;
    const path     = `questions/${filename}`;

    const { error } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, compressed, { contentType, upsert: false });

    if (error) {
      console.error('[upload-image]', error);
      return NextResponse.json({ success: false, message: 'Gagal upload: ' + error.message }, { status: 500 });
    }

    const { data: urlData } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);

    return NextResponse.json({
      success: true,
      url:  urlData.publicUrl,
      path,
      info: { originalKB, compressedKB, savingPct, format: outputExt },
    });

  } catch (err) {
    console.error('[upload-image]', err);
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}