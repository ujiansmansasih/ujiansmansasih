import sharp from 'sharp';

export const MAX_UPLOAD_SIZE_MB = 25;

type OutputFormat = 'webp' | 'png';
export type OptimizeProfile = 'question' | 'logo' | 'background' | 'favicon' | 'avatar';

type OptimizePreset = {
  maxHeight: number;
  targetKB: number;
  widthSteps: number[];
  qualitySteps: number[];
  format: OutputFormat;
};

const PRESETS: Record<OptimizeProfile, OptimizePreset> = {
  question: {
    maxHeight: 1280,
    targetKB: 300,
    widthSteps: [1280, 1120, 960, 840],
    qualitySteps: [80, 74, 68, 62, 56],
    format: 'webp',
  },
  logo: {
    maxHeight: 512,
    targetKB: 120,
    widthSteps: [512, 420, 360, 280, 220],
    qualitySteps: [85, 78, 72, 65],
    format: 'webp',
  },
  background: {
    maxHeight: 1200,
    targetKB: 380,
    widthSteps: [1920, 1600, 1366, 1200, 1024],
    qualitySteps: [82, 76, 70, 64, 58],
    format: 'webp',
  },
  favicon: {
    maxHeight: 256,
    targetKB: 48,
    widthSteps: [256, 192, 160, 128, 96],
    qualitySteps: [92, 84, 76],
    format: 'png',
  },
  avatar: {
    maxHeight: 400,
    targetKB: 48,
    widthSteps: [400, 320, 256, 200],
    qualitySteps: [86, 80, 74, 68, 60],
    format: 'webp',
  },
};

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/tiff',
  'image/avif',
]);

type OptimizeSuccess = {
  ok: true;
  buffer: Buffer;
  contentType: 'image/webp' | 'image/png';
  extension: 'webp' | 'png';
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

export async function optimizeUploadedImage(
  file: File,
  profile: OptimizeProfile = 'question'
): Promise<OptimizeImageResult> {
  if (!file) {
    return { ok: false, status: 400, message: 'File tidak ditemukan.' };
  }

  const fileType = file.type?.toLowerCase() || '';
  if (fileType && !ALLOWED_MIME.has(fileType) && !file.name.match(/\.(jpe?g|png|gif|webp|bmp|tiff?|avif)$/i)) {
    return {
      ok: false,
      status: 400,
      message: 'Format gambar tidak didukung. Harap gunakan JPG, PNG, GIF, WEBP, BMP, atau AVIF.',
    };
  }

  if (file.size > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
    return {
      ok: false,
      status: 400,
      message: `Ukuran file terlalu besar (maksimal ${MAX_UPLOAD_SIZE_MB} MB).`,
    };
  }

  try {
    const inputBuffer = Buffer.from(await file.arrayBuffer());
    const originalKB = Math.max(1, Math.round(inputBuffer.length / 1024));
    const isAnimated = fileType === 'image/gif' || fileType === 'image/webp';
    const preset = PRESETS[profile] || PRESETS.question;

    const base = sharp(inputBuffer, { animated: isAnimated }).rotate();

    let bestBuffer: Buffer | null = null;
    let bestSize = Number.MAX_SAFE_INTEGER;
    let bestQuality = preset.qualitySteps[0];

    let reachedTarget = false;

    for (const width of preset.widthSteps) {
      for (const quality of preset.qualitySteps) {
        const resized = base
          .clone()
          .resize({
            width,
            height: preset.maxHeight,
            fit: 'inside',
            withoutEnlargement: true,
          });

        const output = preset.format === 'png'
          ? await resized
            .png({
              compressionLevel: 9,
              palette: true,
              quality,
              effort: 10,
            })
            .toBuffer()
          : await resized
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
        if (outKB <= preset.targetKB) {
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
    const savingPct = inputBuffer.length > 0
      ? Math.round((1 - bestBuffer.length / inputBuffer.length) * 100)
      : 0;
    const meta = await sharp(bestBuffer, { animated: true }).metadata();
    const contentType = preset.format === 'png' ? 'image/png' : 'image/webp';
    const extension = preset.format === 'png' ? 'png' : 'webp';

    return {
      ok: true,
      buffer: bestBuffer,
      contentType,
      extension,
      info: {
        originalKB,
        compressedKB,
        savingPct,
        width: meta.width || 0,
        height: meta.height || 0,
        quality: bestQuality,
        targetKB: preset.targetKB,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 500,
      message: 'Gagal mengoptimasi gambar: ' + (err?.message || String(err)),
    };
  }
}
