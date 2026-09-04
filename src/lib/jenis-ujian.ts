// src/lib/jenis-ujian.ts
import { supabaseAdmin } from '@/lib/supabase';

export const JENIS_UJIAN_OPTIONS = [
  'Penilaian Tengah Semester Ganjil',
  'Sumatif Akhir Semester',
  'Penilaian Tengah Semester Genap',
  'Sumatif Akhir Tahun',
] as const;

export type JenisUjian = (typeof JENIS_UJIAN_OPTIONS)[number];

export const DEFAULT_JENIS_UJIAN: JenisUjian = 'Sumatif Akhir Tahun';

/**
 * Mengambil jenis ujian aktif dari database config.
 * Default ke 'Sumatif Akhir Tahun' jika belum disetel.
 */
export async function getActiveJenisUjian(): Promise<string> {
  try {
    const { data, error } = await supabaseAdmin
      .from('config')
      .select('value')
      .eq('key', 'active_jenis_ujian')
      .maybeSingle();

    if (error || !data?.value) {
      return DEFAULT_JENIS_UJIAN;
    }
    return String(data.value).trim() || DEFAULT_JENIS_UJIAN;
  } catch {
    return DEFAULT_JENIS_UJIAN;
  }
}
