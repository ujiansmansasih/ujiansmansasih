export type SupervisiItemKey =
  | 'komp1_1'
  | 'komp1_2'
  | 'komp1_3'
  | 'komp1_4'
  | 'komp2_1'
  | 'komp2_2'
  | 'komp2_3'
  | 'komp2_4'
  | 'komp2_5'
  | 'komp3_1'
  | 'komp3_2'
  | 'komp3_3'
  | 'komp3_4';

export type SupervisiItemState = {
  checked: boolean;
  score: number;
};

export type SupervisiItemsMap = Record<SupervisiItemKey, SupervisiItemState>;

export type SupervisiComponentDefinition = {
  code: 'I' | 'II' | 'III';
  title: string;
  items: Array<{
    key: SupervisiItemKey;
    instrument: string;
    indicator: string;
  }>;
};

export const SUPERVISI_COMPONENTS: SupervisiComponentDefinition[] = [
  {
    code: 'I',
    title: 'Administrasi Soal',
    items: [
      { key: 'komp1_1', instrument: 'Kisi-kisi Soal', indicator: 'Ada dan selaras dengan Tujuan Pembelajaran (TP)' },
      { key: 'komp1_2', instrument: 'Kartu Soal', indicator: 'Tersedianya dan mencantumkan Level Kognitif (C1-C6)' },
      { key: 'komp1_3', instrument: 'Pedoman Skor', indicator: 'Adanya Pedoman Penskoran/Rubrik penilaian yang jelas' },
      { key: 'komp1_4', instrument: 'Identitas', indicator: 'Kesesuaian identitas pada naskah soal (Sekolah, Nama Guru, NIP)' },
    ],
  },
  {
    code: 'II',
    title: 'Kualitas Soal',
    items: [
      { key: 'komp2_1', instrument: 'Fungsi Stimulus', indicator: 'Soal menggunakan stimulus (gambar, grafik, foto) yang bermakna, bukan sekadar hiasan' },
      { key: 'komp2_2', instrument: 'Variasi Tipe Soal', indicator: 'Terdapat kombinasi PG, PG Kompleks, Menjodohkan, Benar/Salah, dan Esai' },
      { key: 'komp2_3', instrument: 'Kedalaman Kognitif', indicator: 'Proporsi soal HOTS (Analisis, Evaluasi, Kreasi) tersedia minimal 20-30%' },
      { key: 'komp2_4', instrument: 'Kontekstual', indicator: 'Soal mengangkat fenomena nyata atau kearifan lokal' },
      { key: 'komp2_5', instrument: 'Integrasi Karakter', indicator: 'Soal mencerminkan minimal satu dari 8 Dimensi Profil Lulusan' },
    ],
  },
  {
    code: 'III',
    title: 'Distribusi Tingkat Kesulitan dan Bahasa',
    items: [
      { key: 'komp3_1', instrument: 'Soal Mudah (LOTS)', indicator: 'Prosentase ideal jumlah soal 20-30%' },
      { key: 'komp3_2', instrument: 'Soal Sedang (MOTS)', indicator: 'Prosentase ideal jumlah soal 50%' },
      { key: 'komp3_3', instrument: 'Soal Sulit (HOTS)', indicator: 'Prosentase ideal jumlah soal 20-30%' },
      { key: 'komp3_4', instrument: 'Kualitas Bahasa (PUEBI)', indicator: 'Standar ejaan bahasa Indonesia yang baik' },
    ],
  },
];

export const SUPERVISI_ITEM_KEYS: SupervisiItemKey[] = SUPERVISI_COMPONENTS.flatMap(component =>
  component.items.map(item => item.key)
);

export function buildDefaultSupervisiItems(): SupervisiItemsMap {
  return SUPERVISI_ITEM_KEYS.reduce((acc, key) => {
    acc[key] = { checked: false, score: 0 };
    return acc;
  }, {} as SupervisiItemsMap);
}

function sanitizeScore(raw: unknown): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  const rounded = Math.floor(parsed);
  if (rounded < 1 || rounded > 4) return 0;
  return rounded;
}

export function normalizeSupervisiItems(raw: unknown): SupervisiItemsMap {
  const base = buildDefaultSupervisiItems();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }

  const source = raw as Record<string, unknown>;
  for (const key of SUPERVISI_ITEM_KEYS) {
    const row = source[key];
    const checked = Boolean((row as { checked?: unknown } | null)?.checked);
    const score = checked ? sanitizeScore((row as { score?: unknown } | null)?.score) || 1 : 0;
    base[key] = { checked, score };
  }
  return base;
}

export function computeSupervisiSummary(items: SupervisiItemsMap) {
  const totalItems = SUPERVISI_ITEM_KEYS.length;
  const checkedCount = SUPERVISI_ITEM_KEYS.filter(key => items[key]?.checked).length;
  const totalScore = SUPERVISI_ITEM_KEYS.reduce((sum, key) => sum + Number(items[key]?.score || 0), 0);
  const maxScore = totalItems * 4;
  return { totalItems, checkedCount, totalScore, maxScore };
}
