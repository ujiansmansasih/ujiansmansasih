// src/app/api/images/route.ts
// Upload & list gambar ke Supabase Storage (menggantikan Google Drive di GAS)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// GET: Daftar gambar
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  const { data: user } = await supabaseAdmin
    .from('users')
    .select('session_token, role')
    .eq('user_id', userID || '')
    .single();

  if (!user || user.session_token !== token || user.role === 'Siswa') {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const { data: images } = await supabaseAdmin
    .from('images')
    .select('*')
    .order('created_at', { ascending: false });

  return NextResponse.json(images || []);
}

// POST: Upload gambar
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const userID = formData.get('userID') as string;
    const token = formData.get('token') as string;

    const { data: user } = await supabaseAdmin
      .from('users')
      .select('session_token, role')
      .eq('user_id', userID)
      .single();

    if (!user || user.session_token !== token || user.role === 'Siswa') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    if (!file) return NextResponse.json({ success: false, message: 'File tidak ada.' });

    const fileExt = file.name.split('.').pop();
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${fileExt}`;
    const storagePath = `uploads/${fileName}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { error: uploadError } = await supabaseAdmin.storage
      .from('exam-images')
      .upload(storagePath, buffer, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { data: urlData } = supabaseAdmin.storage
      .from('exam-images')
      .getPublicUrl(storagePath);

    const publicUrl = urlData.publicUrl;

    // Simpan ke tabel images
    await supabaseAdmin.from('images').insert({
      file_name: file.name,
      storage_path: storagePath,
      public_url: publicUrl,
    });

    return NextResponse.json({ success: true, url: publicUrl });
  } catch (err) {
    console.error('Upload error:', err);
    return NextResponse.json({ success: false, message: 'Upload gagal: ' + String(err) });
  }
}

// DELETE: Hapus gambar
export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, imageId, storagePath } = await request.json();

    const { data: user } = await supabaseAdmin
      .from('users')
      .select('session_token, role')
      .eq('user_id', userID)
      .single();

    if (!user || user.session_token !== token || user.role !== 'Admin') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    if (storagePath) {
      await supabaseAdmin.storage.from('exam-images').remove([storagePath]);
    }

    await supabaseAdmin.from('images').delete().eq('id', imageId);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, message: 'Gagal hapus gambar.' });
  }
}
