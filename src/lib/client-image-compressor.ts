/**
 * Kompresi gambar otomatis di sisi browser (Client-Side)
 * Mengubah resolusi & ukuran file menjadi ultra-ringan (WebP/PNG) tanpa mengurangi ketajaman visual.
 */

export type ClientImageCompressPreset = 'logo' | 'background' | 'favicon' | 'question';

interface PresetConfig {
  maxDimension: number;
  quality: number;
  format: 'image/webp' | 'image/png';
}

const CLIENT_PRESETS: Record<ClientImageCompressPreset, PresetConfig> = {
  logo: {
    maxDimension: 800,
    quality: 0.9,
    format: 'image/webp',
  },
  background: {
    maxDimension: 1920,
    quality: 0.88,
    format: 'image/webp',
  },
  favicon: {
    maxDimension: 256,
    quality: 0.95,
    format: 'image/png',
  },
  question: {
    maxDimension: 1280,
    quality: 0.85,
    format: 'image/webp',
  },
};

export async function compressImageClientSide(
  file: File,
  presetType: ClientImageCompressPreset = 'question'
): Promise<File> {
  // Jika bukan gambar atau tipe SVG, kembalikan langsung
  if (!file || !file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    return file;
  }

  const preset = CLIENT_PRESETS[presetType] || CLIENT_PRESETS.question;

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let { width, height } = img;
      if (width > preset.maxDimension || height > preset.maxDimension) {
        if (width > height) {
          height = Math.round((height * preset.maxDimension) / width);
          width = preset.maxDimension;
        } else {
          width = Math.round((width * preset.maxDimension) / height);
          height = preset.maxDimension;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        resolve(file);
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);

      // Support canvas export to webp / png
      const mime = preset.format;
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }

          const ext = mime === 'image/webp' ? '.webp' : '.png';
          const cleanName = file.name.replace(/\.[^/.]+$/, '') + ext;
          const compressedFile = new File([blob], cleanName, {
            type: mime,
            lastModified: Date.now(),
          });

          resolve(compressedFile);
        },
        mime,
        preset.quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };

    img.src = objectUrl;
  });
}
