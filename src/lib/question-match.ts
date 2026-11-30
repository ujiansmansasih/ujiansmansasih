// Normalisasi teks soal untuk pencocokan saat kloning antar kelas

/**
 * Membersihkan tag HTML, entitas HTML umum, dan spasi berlebih dari isi soal
 * agar pencocokan isi soal konsisten meskipun format HTML-nya sedikit berbeda.
 */
export function normalizeQuestionText(str: unknown): string {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/<[^>]*>/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Menghasilkan kunci pencocokan butir soal berdasarkan teks ternormalisasi,
 * dengan fallback ke tipe + gambar/opsi jika soal hanya berisi gambar tanpa teks.
 */
export function buildQuestionMatchKey(q: {
  content?: unknown;
  image_url?: unknown;
  type?: unknown;
  options?: unknown;
}): string {
  const cleanText = normalizeQuestionText(q.content);
  if (cleanText) return `text:${cleanText}`;

  const imageUrl = String(q.image_url || '').trim();
  if (imageUrl) return `img:${String(q.type || '').trim().toLowerCase()}:${imageUrl}`;

  const rawOptions = Array.isArray(q.options) ? JSON.stringify(q.options) : String(q.options || '').trim();
  if (rawOptions && rawOptions !== '[]') {
    return `opts:${String(q.type || '').trim().toLowerCase()}:${rawOptions}`;
  }

  return '';
}
