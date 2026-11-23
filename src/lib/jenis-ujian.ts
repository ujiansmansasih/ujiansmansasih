// src/lib/jenis-ujian.ts
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import {
  DEFAULT_JENIS_UJIAN,
  JENIS_UJIAN_OPTIONS,
  getJenisUjianShortLabel,
  type JenisUjian,
} from '@/lib/app-config-utils';

export { JENIS_UJIAN_OPTIONS, DEFAULT_JENIS_UJIAN, getJenisUjianShortLabel };
export type { JenisUjian };

/**
 * Mengambil jenis ujian aktif dari cache config.
 * Default ke 'Asesmen Sumatif Akhir Tahun' jika belum disetel.
 */
export async function getActiveJenisUjian(): Promise<string> {
  try {
    const configMap = await getCachedConfigMap();
    const raw = configMap.active_jenis_ujian;
    return String(raw || '').trim() || DEFAULT_JENIS_UJIAN;
  } catch {
    return DEFAULT_JENIS_UJIAN;
  }
}
