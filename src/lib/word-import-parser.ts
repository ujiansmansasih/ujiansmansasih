export type TipeSoal = 'PG' | 'PG_KOMPLEKS' | 'BS' | 'JODOH' | 'Esai';

export interface ParsedBlock {
  nomor: number;
  tipe: TipeSoal;
  point: number | null;
  content: string;
  imageUrl: string;
  opsiBesar: Record<string, string>;
  opsiKecil: Record<string, string>;
  kunci: string;
}

export interface InsertPayload {
  type: TipeSoal;
  subject: string;
  kelas: string;
  content: string;
  image_url: string;
  options: unknown;
  correct_answer: string;
  is_required: boolean;
  point: number;
  tags: string[];
}

interface QuestionStartInfo {
  nomor: number;
  typeHint: TipeSoal | null;
}

export const DEFAULT_IMPORT_POINT = 1;
export const PLACEHOLDER_PG_KEY = '__WAJIB_SET_KUNCI_PG__';

export function normalizeType(raw: string): TipeSoal | null {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (!clean) return null;

  if (clean === 'pg' || clean === 'pilihan_ganda') return 'PG';
  if (
    clean === 'kompleks' ||
    clean === 'pg_kompleks' ||
    clean === 'pgkompleks' ||
    clean === 'pilihan_ganda_kompleks'
  ) return 'PG_KOMPLEKS';
  if (clean === 'bs' || clean === 'benar_salah') return 'BS';
  if (clean === 'jodoh' || clean === 'menjodohkan') return 'JODOH';
  if (clean === 'esai' || clean === 'essay' || clean === 'uraian') return 'Esai';
  return null;
}

export function resolveTypeHint(raw: string): TipeSoal | null {
  const direct = normalizeType(raw);
  if (direct) return direct;

  const inParen = String(raw || '').match(/\(([^)]+)\)/);
  if (inParen) {
    const byParen = normalizeType(inParen[1]);
    if (byParen) return byParen;
  }

  const normalized = String(raw || '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalizeType(normalized);
}

export function parsePoint(raw: string): number | null {
  const value = String(raw || '').trim().replace(',', '.');
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * Memisahkan atribut poin yang ditulis sebaris di akhir baris Kunci,
 * misalnya "E, Poin: 3" atau "A, C, D; Poin: 2,5".
 */
export function splitKunciAndInlinePoint(raw: string): { kunci: string; point: number | null } {
  const text = String(raw || '').trim();
  if (!text) return { kunci: '', point: null };

  const match = text.match(
    /(?:^|[\s,;|]+)(?:Poin|Point|Nilai|Skor)\s*[:=\-]?\s*(\d+(?:[.,]\d+)?)\s*$/i,
  );
  if (!match || match.index === undefined) {
    return { kunci: text, point: null };
  }

  const parsedPoint = parsePoint(match[1]);
  if (parsedPoint === null) {
    return { kunci: text, point: null };
  }

  const cleanedKunci = text
    .slice(0, match.index)
    .replace(/[\s,;|]+$/, '')
    .trim();

  return { kunci: cleanedKunci, point: parsedPoint };
}

/**
 * Memisahkan atribut kunci yang ditulis sebaris setelah Poin,
 * misalnya "3, Kunci: E".
 */
export function splitPoinAndInlineKunci(raw: string): { point: number | null; kunci: string | null } {
  const text = String(raw || '').trim();
  if (!text) return { point: null, kunci: null };

  const match = text.match(
    /^(\d+(?:[.,]\d+)?)\s*(?:[\s,;|]+(?:Kunci(?:\s+Jawaban)?|Jawaban)\s*[:=\-]?\s*(.*))$/i,
  );
  if (!match) {
    return { point: parsePoint(text), kunci: null };
  }

  return {
    point: parsePoint(match[1]),
    kunci: String(match[2] || '').trim(),
  };
}

function toBenarSalah(raw: string): 'Benar' | 'Salah' {
  return raw.trim().toLowerCase() === 'benar' ? 'Benar' : 'Salah';
}

export function normalizeInputLine(raw: string): string {
  return String(raw || '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/^[\u2022\u25CF\u25AA\u25E6]+\s*/g, '')
    .replace(/\t+/g, ' ')
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

export function htmlToImportLines(html: string): string[] {
  const normalized = String(html || '')
    .replace(/\r/g, '')
    .replace(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi, '\nGambar: $1\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote|pre)>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, '\t')
    .replace(/<[^>]*>/g, '');

  return decodeHtmlEntities(normalized)
    .split('\n')
    .map((line) => normalizeInputLine(line))
    .filter(Boolean);
}

export function parseQuestionStart(rawLine: string): QuestionStartInfo | null {
  const line = normalizeInputLine(rawLine);
  if (!line) return null;
  const typeCode = '(PG(?:[\\s_]+KOMPLEKS)?|PILIHAN[\\s_]+GANDA(?:[\\s_]+KOMPLEKS)?|KOMPLEKS|BS|BENAR[\\s_]+SALAH|JODOH|MENJODOHKAN|ESAI|ESSAY|URAIAN)';

  // Format template baku:
  // 1 - PG
  // 2 - KOMPLEKS
  // 3.            (tipe boleh diisi lewat baris "Tipe:")
  // 4. PG         (opsional)
  const withDash = line.match(new RegExp(`^(\\d+)\\s*[-\\u2013\\u2014]\\s*${typeCode}\\s*$`, 'i'));
  if (withDash) {
    const nomor = Number.parseInt(withDash[1], 10);
    if (!Number.isFinite(nomor) || nomor <= 0) return null;
    return {
      nomor,
      typeHint: resolveTypeHint(withDash[2] || ''),
    };
  }

  const withDot = line.match(new RegExp(`^(\\d+)\\s*[\\.\\)]\\s*(?:${typeCode})?\\s*$`, 'i'));
  if (withDot) {
    const nomor = Number.parseInt(withDot[1], 10);
    if (!Number.isFinite(nomor) || nomor <= 0) return null;
    return {
      nomor,
      typeHint: resolveTypeHint(withDot[2] || ''),
    };
  }

  return null;
}

function inferQuestionType(input: {
  typeHint: TipeSoal | null;
  opsiBesar: Record<string, string>;
  opsiKecil: Record<string, string>;
  kunci: string;
}): TipeSoal {
  if (input.typeHint) return input.typeHint;

  const upperCount = Object.keys(input.opsiBesar).length;
  const lowerCount = Object.keys(input.opsiKecil).length;
  if (upperCount === 0 && lowerCount === 0) return 'Esai';
  if (upperCount > 0 && lowerCount > 0) return 'JODOH';

  const key = String(input.kunci || '').trim();
  if (key) {
    if (/[A-E]/i.test(key) && /\b(?:benar|salah)\b/i.test(key)) return 'BS';
    const chunks = key.split(/[,;]+/).map((item) => item.trim()).filter(Boolean);
    if (chunks.length > 1) return 'PG_KOMPLEKS';
  }

  return 'PG';
}

function appendInline(current: string, fragment: string): string {
  const next = fragment.trim();
  if (!next) return current.trim();
  return current ? `${current} ${next}`.trim() : next;
}

export function parseQuestionBlocks(lines: string[]): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let i = 0;
  let currentTypeFromHeader: TipeSoal | null = null;

  while (i < lines.length) {
    const headerTypeMatch = lines[i].match(/^(?:TIPE|JENIS)\s+SOAL\s*[:=\-]?\s*(.+)$/i);
    if (headerTypeMatch) {
      const resolvedType = resolveTypeHint(headerTypeMatch[1]);
      if (resolvedType) currentTypeFromHeader = resolvedType;
      i++;
      continue;
    }

    const start = parseQuestionStart(lines[i]);
    if (!start) {
      i++;
      continue;
    }

    const nomor = start.nomor || blocks.length + 1;
    i++;

    let typeHint: TipeSoal | null = start.typeHint || currentTypeFromHeader;
    let point: number | null = null;
    let content = '';
    let imageUrl = '';
    let kunci = '';
    const opsiBesar: Record<string, string> = {};
    const opsiKecil: Record<string, string> = {};
    let inContent = true;
    let lastTarget:
      | { kind: 'content' }
      | { kind: 'kunci' }
      | { kind: 'image' }
      | { kind: 'opsiBesar'; key: string }
      | { kind: 'opsiKecil'; key: string }
      | null = { kind: 'content' };

    while (i < lines.length && !parseQuestionStart(lines[i])) {
      const line = normalizeInputLine(lines[i]);
      if (!line) {
        i++;
        continue;
      }

      const nextHeaderTypeMatch = line.match(/^(?:TIPE|JENIS)\s+SOAL\s*[:=\-]?\s*(.+)$/i);
      if (nextHeaderTypeMatch) {
        const resolvedType = resolveTypeHint(nextHeaderTypeMatch[1]);
        if (resolvedType) {
          typeHint = resolvedType;
          currentTypeFromHeader = resolvedType;
        }
        inContent = false;
        lastTarget = null;
        i++;
        continue;
      }

      const tipeMatch = line.match(/^(?:Tipe|Jenis)(?:\s+Soal)?\s*[:=\-]\s*(.+)$/i);
      if (tipeMatch) {
        typeHint = resolveTypeHint(tipeMatch[1]) || typeHint;
        inContent = true;
        lastTarget = { kind: 'content' };
        i++;
        continue;
      }

      const poinMatch = line.match(/^(?:Poin|Point|Nilai|Skor)(?:\s*[:=\-]\s*|\s+(?=\d))(.+)$/i);
      if (poinMatch) {
        const parsed = splitPoinAndInlineKunci(poinMatch[1]);
        point = parsed.point;
        if (parsed.kunci !== null) {
          kunci = parsed.kunci;
          inContent = false;
          lastTarget = { kind: 'kunci' };
        } else {
          lastTarget = inContent ? { kind: 'content' } : null;
        }
        i++;
        continue;
      }

      const soalMatch = line.match(/^(?:Soal|Pertanyaan|Question)\s*[:=\-]\s*(.*)$/i);
      if (soalMatch) {
        content = soalMatch[1].trim();
        inContent = true;
        lastTarget = { kind: 'content' };
        i++;
        continue;
      }

      const gambarMatch = line.match(/^(?:Gambar|Image|Img)\s*[:=\-]\s*(.*)$/i);
      if (gambarMatch) {
        const nextImg = gambarMatch[1].trim();
        if (nextImg && !imageUrl) {
          imageUrl = nextImg;
        }
        if (!inContent) {
          lastTarget = { kind: 'image' };
        }
        i++;
        continue;
      }

      const kunciMatch = line.match(/^(?:Kunci(?:\s+Jawaban)?|Jawaban)\s*[:=\-]\s*(.*)$/i);
      if (kunciMatch) {
        const extracted = splitKunciAndInlinePoint(kunciMatch[1]);
        kunci = extracted.kunci;
        if (extracted.point !== null) {
          point = extracted.point;
        }
        inContent = false;
        lastTarget = { kind: 'kunci' };
        i++;
        continue;
      }

      const opsiBesarMatch = line.match(/^(?:\(([A-E])\)\s*[\.\):\-]?\s*|([A-E])\s*[\.\):\-]\s*)(.*)$/);
      if (opsiBesarMatch) {
        const key = (opsiBesarMatch[1] || opsiBesarMatch[2]).toUpperCase();
        opsiBesar[key] = opsiBesarMatch[3].trim();
        inContent = false;
        lastTarget = { kind: 'opsiBesar', key };
        i++;
        continue;
      }

      const opsiKecilMatch = line.match(/^(?:\(([a-e])\)\s*[\.\):\-]?\s*|([a-e])\s*[\.\):\-]\s*)(.*)$/);
      if (opsiKecilMatch) {
        const key = (opsiKecilMatch[1] || opsiKecilMatch[2]).toLowerCase();
        opsiKecil[key] = opsiKecilMatch[3].trim();
        inContent = false;
        lastTarget = { kind: 'opsiKecil', key };
        i++;
        continue;
      }

      let usedAsContinuation = false;
      if (lastTarget?.kind === 'opsiBesar') {
        opsiBesar[lastTarget.key] = appendInline(opsiBesar[lastTarget.key] || '', line);
        usedAsContinuation = true;
      } else if (lastTarget?.kind === 'opsiKecil') {
        opsiKecil[lastTarget.key] = appendInline(opsiKecil[lastTarget.key] || '', line);
        usedAsContinuation = true;
      } else if (lastTarget?.kind === 'kunci') {
        const extracted = splitKunciAndInlinePoint(appendInline(kunci, line));
        kunci = extracted.kunci;
        if (extracted.point !== null) {
          point = extracted.point;
        }
        usedAsContinuation = true;
      } else if (lastTarget?.kind === 'image') {
        imageUrl = appendInline(imageUrl, line);
        usedAsContinuation = true;
      }

      if (usedAsContinuation) {
        i++;
        continue;
      }

      if (inContent) {
        content = content ? `${content}\n${line}` : line;
        lastTarget = { kind: 'content' };
      }

      i++;
    }

    if (content.trim() || imageUrl.trim()) {
      const tipe = inferQuestionType({
        typeHint,
        opsiBesar,
        opsiKecil,
        kunci,
      });
      blocks.push({
        nomor,
        tipe,
        point,
        content: content.trim(),
        imageUrl,
        opsiBesar,
        opsiKecil,
        kunci,
      });
    }
  }

  return blocks;
}

export function buildQuestion(
  block: ParsedBlock,
  subject: string,
  kelas: string,
): { data?: InsertPayload; error?: string; warning?: string } {
  const warnings: string[] = [];
  const isEssay = block.tipe === 'Esai';
  const resolvedPoint = isEssay
    ? 0
    : block.point && block.point > 0
      ? block.point
      : DEFAULT_IMPORT_POINT;
  if (!isEssay && (!block.point || block.point <= 0)) {
    warnings.push(`poin kosong, otomatis pakai default ${DEFAULT_IMPORT_POINT}`);
  }

  const optionsBesarByLetter: Record<string, string> = {};
  ['A', 'B', 'C', 'D', 'E'].forEach((letter) => {
    if (block.opsiBesar[letter]) optionsBesarByLetter[letter] = block.opsiBesar[letter];
  });
  if (Object.keys(optionsBesarByLetter).length === 0 && block.tipe !== 'JODOH') {
    ['a', 'b', 'c', 'd', 'e'].forEach((letter) => {
      const val = block.opsiKecil[letter];
      if (val) optionsBesarByLetter[letter.toUpperCase()] = val;
    });
    if (Object.keys(optionsBesarByLetter).length > 0) {
      warnings.push('opsi ditulis huruf kecil (a-e), otomatis dibaca sebagai A-E');
    }
  }

  // Pertahankan newline (\n) agar konsisten dengan input manual (<textarea>)
  // dan tampilan HTML yang sudah memakai whitespace-pre-line tanpa memunculkan "<br>".
  const base: Omit<InsertPayload, 'options' | 'correct_answer'> = {
    type: block.tipe,
    subject,
    kelas,
    content: block.content,
    image_url: block.imageUrl,
    is_required: block.tipe !== 'Esai',
    point: resolvedPoint,
    tags: [],
  };

  if (block.tipe === 'Esai') {
    return {
      data: { ...base, options: [], correct_answer: block.kunci || '' },
      warning: warnings.length > 0 ? warnings.join('; ') : undefined,
    };
  }

  if (block.tipe === 'PG' || block.tipe === 'PG_KOMPLEKS') {
    const requiredLetters = ['A', 'B', 'C', 'D', 'E'];
    const missingLetters = requiredLetters.filter((letter) => !String(optionsBesarByLetter[letter] || '').trim());
    if (missingLetters.length > 0) {
      return {
        error: `PG/PG_KOMPLEKS wajib 5 opsi A-E. Opsi kosong: ${missingLetters.join(', ')}.`,
      };
    }
    const options = requiredLetters.map((letter) => optionsBesarByLetter[letter].trim());
    const findLetterFromToken = (rawToken: string): string | null => {
      const token = String(rawToken || '').trim();
      if (!token) return null;
      const upper = token.toUpperCase();
      if (/^[A-E]$/.test(upper)) return upper;

      const normalizedToken = token.toLowerCase();
      const matched = requiredLetters.find((letter) => (
        String(optionsBesarByLetter[letter] || '').trim().toLowerCase() === normalizedToken
      ));
      return matched || null;
    };

    if (block.tipe === 'PG') {
      const keyLetter = findLetterFromToken(block.kunci);
      let correctAnswer = keyLetter || block.kunci.trim();
      if (!correctAnswer) {
        correctAnswer = PLACEHOLDER_PG_KEY;
        warnings.push('kunci PG kosong, wajib diisi manual di Bank Soal');
      }
      return {
        data: { ...base, options, correct_answer: correctAnswer },
        warning: warnings.length > 0 ? warnings.join('; ') : undefined,
      };
    }

    const rawKeys = block.kunci.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
    const correctLetters = Array.from(new Set(
      rawKeys
        .map((key) => findLetterFromToken(key))
        .filter((key): key is string => Boolean(key))
    ));
    if (correctLetters.length === 0) {
      warnings.push('kunci PG_KOMPLEKS kosong, wajib diisi manual di Bank Soal');
    }

    return {
      data: { ...base, options, correct_answer: correctLetters.join(', ') },
      warning: warnings.length > 0 ? warnings.join('; ') : undefined,
    };
  }

  if (block.tipe === 'BS') {
    const statements = ['A', 'B', 'C', 'D', 'E']
      .map((letter) => optionsBesarByLetter[letter] || '')
      .filter(Boolean);
    if (statements.length < 2) return { error: 'minimal 2 pernyataan A-E harus diisi untuk BS.' };

    const idxMap: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, E: 4 };
    const keyObj: Record<string, 'Benar' | 'Salah'> = {};
    block.kunci.split(/[,;]+/).forEach((part) => {
      const m = part.trim().match(/^([A-E])[\.:=\-\s]+(Benar|Salah)$/i);
      if (!m) return;
      const idx = idxMap[m[1].toUpperCase()];
      if (idx === undefined) return;
      keyObj[String(idx)] = toBenarSalah(m[2]);
    });
    if (Object.keys(keyObj).length === 0) {
      warnings.push('kunci BS kosong, wajib diisi manual di Bank Soal');
    }

    return {
      data: { ...base, options: statements, correct_answer: JSON.stringify(keyObj) },
      warning: warnings.length > 0 ? warnings.join('; ') : undefined,
    };
  }

  if (block.tipe === 'JODOH') {
    const questions = Object.keys(block.opsiBesar)
      .sort()
      .map((letter) => ({ letter, text: block.opsiBesar[letter] }))
      .filter((item) => item.text);

    const answerMap = Object.keys(block.opsiKecil).reduce((acc: Record<string, string>, key) => {
      acc[key.toLowerCase()] = block.opsiKecil[key];
      return acc;
    }, {});

    const keyPairs: Record<string, string> = {};
    block.kunci.split(/[,;]+/).forEach((part) => {
      const m = part.trim().match(/^([A-E])[\.:=\-\s]+([a-e])$/i);
      if (!m) return;
      keyPairs[m[1].toUpperCase()] = m[2].toLowerCase();
    });

    const pairs: Array<{ q: string; a: string }> = [];
    if (Object.keys(keyPairs).length > 0) {
      questions.forEach((item) => {
        const answerKey = keyPairs[item.letter];
        const answerText = answerKey ? answerMap[answerKey] : '';
        if (item.text && answerText) pairs.push({ q: item.text, a: answerText });
      });
    } else {
      const answerList = Object.keys(answerMap)
        .sort()
        .map((key) => answerMap[key]);
      questions.forEach((item, idx) => {
        const answerText = answerList[idx] || '';
        if (item.text && answerText) pairs.push({ q: item.text, a: answerText });
      });
      if (pairs.length > 0) {
        warnings.push('kunci JODOH kosong, sementara dipasangkan otomatis berdasarkan urutan');
      }
    }

    if (pairs.length < 2) return { error: 'format JODOH belum lengkap.' };
    return {
      data: { ...base, options: pairs, correct_answer: 'Auto-Check' },
      warning: warnings.length > 0 ? warnings.join('; ') : undefined,
    };
  }

  return { error: 'tipe soal tidak dikenali.' };
}
