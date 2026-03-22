'use client';
// src/app/dashboard/images/page.tsx — Galeri Gambar (Supabase Storage)

import { useEffect, useState, useRef } from 'react';
import { SessionUser } from '@/types';

interface ImageItem {
  id: string;
  file_name: string;
  storage_path: string;
  public_url: string;
  created_at: string;
}

export default function ImagesPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [copied, setCopied] = useState('');
  const [lastUploadInfo, setLastUploadInfo] = useState<{
    originalKB: number;
    compressedKB: number;
    savingPct: number;
    width: number;
    height: number;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    loadImages(s);
  }, []);

  async function loadImages(s: SessionUser) {
    setLoading(true);
    const res = await fetch(`/api/images?userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setImages(Array.isArray(data) ? data : []);
    setLoading(false);
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', e.target.files[0]);
    formData.append('userID', session.userID);
    formData.append('token', session.token);

    const res = await fetch('/api/images', { method: 'POST', body: formData });
    const data = await res.json();
    if (data.success) {
      setLastUploadInfo(data.info || null);
      loadImages(session);
    }
    else alert('Upload gagal: ' + data.message);
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function deleteImage(img: ImageItem) {
    if (!session || !confirm('Hapus gambar ini?')) return;
    await fetch('/api/images', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userID: session.userID, token: session.token, imageId: img.id, storagePath: img.storage_path }),
    });
    loadImages(session);
  }

  function copyUrl(url: string) {
    navigator.clipboard.writeText(url);
    setCopied(url);
    setTimeout(() => setCopied(''), 2000);
  }

  return (
    <div className="space-y-3 fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading">Link Gambar</h1>
          <p className="text-slate-500 text-sm">Upload gambar dan salin link-nya untuk digunakan pada soal ujian</p>
        </div>
        <label className="btn-primary px-5 flex items-center gap-2 cursor-pointer rounded-xl py-2.5">
          {uploading ? <><i className="fas fa-circle-notch fa-spin" /> Mengupload...</> : <><i className="fas fa-upload" /> Upload Gambar</>}
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} disabled={uploading} />
        </label>
      </div>

      {/* Info card */}
      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-start gap-3">
        <i className="fas fa-info-circle text-blue-500 mt-0.5" />
        <div className="text-sm text-blue-700">
          <strong>Cara menggunakan:</strong> Upload gambar, lalu klik ikon salin di bawah gambar untuk mendapatkan URL-nya.
          Masukkan URL tersebut ke kolom "URL Gambar" saat membuat soal.
          <div className="mt-1 text-xs text-blue-600">
            Sistem akan otomatis kompres ke WebP agar lebih ringan untuk mobile/laptop dan hemat storage.
          </div>
          {lastUploadInfo && (
            <div className="mt-2 text-xs text-blue-700">
              Upload terakhir: {lastUploadInfo.originalKB}KB -&gt; {lastUploadInfo.compressedKB}KB (hemat {lastUploadInfo.savingPct}%), resolusi {lastUploadInfo.width}x{lastUploadInfo.height}.
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-48 text-slate-400">
          <i className="fas fa-circle-notch fa-spin text-3xl" />
        </div>
      ) : images.length === 0 ? (
        <div className="dash-card p-12 text-center text-slate-400">
          <i className="fas fa-images text-5xl mb-3 block" />
          Belum ada gambar. Upload gambar pertama Anda!
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {images.map(img => (
            <div key={img.id} className="dash-card overflow-hidden group">
              <div className="relative aspect-video bg-slate-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.public_url} alt={img.file_name}
                  className="w-full h-full object-cover"
                  loading="lazy"
                  decoding="async"
                  onError={e => { (e.target as HTMLImageElement).src = '/placeholder.png'; }}
                />
                {/* Overlay */}
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-all flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100">
                  <button onClick={() => copyUrl(img.public_url)}
                    className="w-9 h-9 bg-white/90 rounded-lg flex items-center justify-center text-slate-700 hover:bg-white transition-all shadow"
                    title="Salin URL">
                    <i className={`fas ${copied === img.public_url ? 'fa-check text-green-600' : 'fa-copy'}`} />
                  </button>
                  <button onClick={() => window.open(img.public_url, '_blank')}
                    className="w-9 h-9 bg-white/90 rounded-lg flex items-center justify-center text-slate-700 hover:bg-white transition-all shadow"
                    title="Buka gambar">
                    <i className="fas fa-external-link-alt" />
                  </button>
                  <button onClick={() => deleteImage(img)}
                    className="w-9 h-9 bg-red-500/90 rounded-lg flex items-center justify-center text-white hover:bg-red-500 transition-all shadow"
                    title="Hapus gambar">
                    <i className="fas fa-trash" />
                  </button>
                </div>
              </div>
              <div className="p-2">
                <p className="text-xs text-slate-600 font-medium truncate">{img.file_name}</p>
                <p className="text-xs text-slate-400">{new Date(img.created_at).toLocaleDateString('id-ID')}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
