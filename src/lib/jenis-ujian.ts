// src/lib/jenis-ujian.ts
import { getCachedConfigMap } from '@/lib/exam-config-cache';

export const JENIS_UJIAN_OPTIONS = [
  'Penilaian Tengah Semester Ganjil',
  'Sumatif Akhir Semester',
  'Penilaian Tengah Semester Genap',
  'Sumatif Akhir Tahun',
] as const;

export type JenisUjian = (typeof JENIS_UJIAN_OPTIONS)[number];

export const DEFAULT_JENIS_UJIAN: JenisUjian = 'Sumatif Akhir Tahun';

/**
 * Mengambil jenis ujian aktif dari cache config.
 * Default ke 'Sumatif Akhir Tahun' jika belum disetel.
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
