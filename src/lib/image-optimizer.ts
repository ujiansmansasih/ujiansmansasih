import sharp from 'sharp';

export const MAX_UPLOAD_SIZE_MB = 5;
const MAX_HEIGHT = 1280;
const TARGET_OUTPUT_KB = 350;
const WIDTH_STEPS = [1280, 1120, 960, 840];
const QUALITY_STEPS = [78, 72, 66, 60, 56];

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

type OptimizeSuccess = {
  ok: true;
  buffer: Buffer;
  contentType: 'image/webp';
  extension: 'webp';
  info: {
    originalKB: number;
    compressedKB: number;
    savingPct: number;
    width: number;
    height: number;
    quality: number;
    targetKB: number;
  };
};

type OptimizeFailure = {
  ok: false;
  status: number;
  message: string;
};

export type OptimizeImageResult = OptimizeSuccess | OptimizeFailure;

export async function optimizeUploadedImage(file: File): Promise<OptimizeImageResult> {
  if (!file) {
    return { ok: false, status: 400, message: 'File tidak ditemukan.' };
  }

  if (!ALLOWED_MIME.has(file.type)) {
    return {
      ok: false,
      status: 400,
      message: 'Hanya JPG, PNG, GIF, WEBP yang diizinkan.',
    };
  }

  if (file.size > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
    return {
      ok: false,
      status: 400,
      message: `Ukuran file maksimal ${MAX_UPLOAD_SIZE_MB} MB.`,
    };
  }

  const inputBuffer = Buffer.from(await file.arrayBuffer());
  const originalKB = Math.max(1, Math.round(inputBuffer.length / 1024));
  const isAnimated = file.type === 'image/gif' || file.type === 'image/webp';

  const base = sharp(inputBuffer, { animated: isAnimated }).rotate();

  let bestBuffer: Buffer | null = null;
  let bestSize = Number.MAX_SAFE_INTEGER;
  let bestQuality = QUALITY_STEPS[0];

  let reachedTarget = false;

  for (const width of WIDTH_STEPS) {
    for (const quality of QUALITY_STEPS) {
      const output = await base
        .clone()
        .resize({
          width,
          height: MAX_HEIGHT,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({
          quality,
          effort: 5,
        })
        .toBuffer();

      if (output.length < bestSize) {
        bestBuffer = output;
        bestSize = output.length;
        bestQuality = quality;
      }

      const outKB = Math.round(output.length / 1024);
      if (outKB <= TARGET_OUTPUT_KB) {
        reachedTarget = true;
        break;
      }
    }

    if (reachedTarget) break;
  }

  if (!bestBuffer) {
    return { ok: false, status: 500, message: 'Gagal memproses gambar.' };
  }

  const compressedKB = Math.max(1, Math.round(bestBuffer.length / 1024));
  const savingPct = Math.round((1 - bestBuffer.length / inputBuffer.length) * 100);
  const meta = await sharp(bestBuffer, { animated: true }).metadata();

  return {
    ok: true,
    buffer: bestBuffer,
    contentType: 'image/webp',
    extension: 'webp',
    info: {
      originalKB,
      compressedKB,
      savingPct,
      width: meta.width || 0,
      height: meta.height || 0,
      quality: bestQuality,
      targetKB: TARGET_OUTPUT_KB,
    },
  };
}
