// src/app/api/question-bank/import-soal/route.ts
import { NextRequest, NextResponse } from 'next/server';
import mammoth from 'mammoth';
import { verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';

type TipeSoal = 'PG' | 'PG_KOMPLEKS' | 'BS' | 'JODOH' | 'Esai';

interface ParsedBlock {
  nomor: number;
  tipe: TipeSoal;
  point: number | null;
  content: string;
  imageUrl: string;
  opsiBesar: Record<string, string>;
  opsiKecil: Record<string, string>;
  kunci: string;
}

interface InsertPayload {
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

type DetailStatus = 'valid' | 'invalid' | 'duplicate' | 'imported' | 'failed';

interface QuestionDetail {
  nomor: number;
  tipe: TipeSoal;
  point: number | null;
  content: string;
  status: DetailStatus;
  message: string;
}

interface ValidatedQuestion {
  block: ParsedBlock;
  data: InsertPayload;
  detailIndex: number;
}

interface PreviewQuestion {
  nomor: number;
  tipe: TipeSoal;
  point: number | null;
  content: string;
}

interface ExistingQuestionRow {
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  options: unknown;
  correct_answer: string;
  point: number;
}

type ImportBatchStatus = 'success' | 'failed' | 'no_new_question';

interface ImportBatchLogPayload {
  userID: string;
  subject: string;
  kelas: string;
  fileName: string;
  total: number;
  valid: number;
  invalid: number;
  duplicate: number;
  importable: number;
  imported: number;
  skipped: number;
  failedInsert: number;
  status: ImportBatchStatus;
  message: string;
}

async function verifySession(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
  return user?.role || null;
}

function normalizeType(raw: string): TipeSoal | null {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (!clean) return null;

  if (clean === 'pg' || clean === 'pilihan_ganda') return 'PG';
  if (clean === 'pg_kompleks' || clean === 'pgkompleks' || clean === 'pilihan_ganda_kompleks') return 'PG_KOMPLEKS';
  if (clean === 'bs' || clean === 'benar_salah') return 'BS';
  if (clean === 'jodoh' || clean === 'menjodohkan') return 'JODOH';
  if (clean === 'esai' || clean === 'essay' || clean === 'uraian') return 'Esai';
  return null;
}

function resolveTypeHint(raw: string): TipeSoal | null {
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

function parsePoint(raw: string): number | null {
  const value = String(raw || '').trim().replace(',', '.');
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

const DEFAULT_IMPORT_POINT = 1;
const PLACEHOLDER_PG_KEY = '__WAJIB_SET_KUNCI_PG__';

function toBenarSalah(raw: string): 'Benar' | 'Salah' {
  return raw.trim().toLowerCase() === 'benar' ? 'Benar' : 'Salah';
}

function normalizeTextForSignature(raw: string): string {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeMaybeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const isJsonLike = (
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  );
  if (!isJsonLike) return raw;

  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
}

function normalizeStructuredForSignature(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') return normalizeTextForSignature(raw);
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return raw;
    return Number(raw.toFixed(6));
  }
  if (typeof raw === 'boolean') return raw;
  if (Array.isArray(raw)) return raw.map((item) => normalizeStructuredForSignature(item));
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    Object.keys(obj).sort().forEach((key) => {
      normalized[key] = normalizeStructuredForSignature(obj[key]);
    });
    return normalized;
  }
  return String(raw);
}

function buildQuestionSignature(input: {
  subject: string;
  kelas: string;
  type: string;
  content: string;
  options: unknown;
  correctAnswer: unknown;
  point: number;
}) {
  const normalized = {
    subject: normalizeTextForSignature(input.subject),
    kelas: normalizeTextForSignature(input.kelas),
    type: normalizeTextForSignature(input.type),
    content: normalizeTextForSignature(input.content),
    options: normalizeStructuredForSignature(normalizeMaybeJson(input.options)),
    correct_answer: normalizeStructuredForSignature(normalizeMaybeJson(input.correctAnswer)),
    point: normalizeStructuredForSignature(input.point),
  };
  return JSON.stringify(normalized);
}

function buildInsertPayloadSignature(data: InsertPayload) {
  return buildQuestionSignature({
    subject: data.subject,
    kelas: data.kelas,
    type: data.type,
    content: data.content,
    options: data.options,
    correctAnswer: data.correct_answer,
    point: data.point,
  });
}

function buildExistingQuestionSignature(row: ExistingQuestionRow) {
  return buildQuestionSignature({
    subject: row.subject,
    kelas: row.kelas,
    type: row.type,
    content: row.content,
    options: row.options,
    correctAnswer: row.correct_answer,
    point: Number(row.point || 0),
  });
}

async function loadExistingSignatureMap(subject: string, kelas: string) {
  const signatureMap = new Map<string, string[]>();

  const { data, error } = await supabaseAdmin
    .from('question_bank')
    .select('bank_id, subject, kelas, type, content, options, correct_answer, point')
    .eq('subject', subject)
    .eq('kelas', kelas);

  if (error) {
    throw new Error(`Gagal membaca data bank soal untuk validasi duplikat: ${error.message}`);
  }

  const rows = (Array.isArray(data) ? data : []) as ExistingQuestionRow[];
  for (const row of rows) {
    const signature = buildExistingQuestionSignature(row);
    const ids = signatureMap.get(signature) || [];
    ids.push(row.bank_id);
    signatureMap.set(signature, ids);
  }

  return signatureMap;
}

function buildImportBatchDetails(payload: ImportBatchLogPayload) {
  const summary = {
    action: 'IMPORT_SOAL_BATCH',
    subject: payload.subject,
    kelas: payload.kelas,
    fileName: payload.fileName || '-',
    total: payload.total,
    valid: payload.valid,
    invalid: payload.invalid,
    duplicate: payload.duplicate,
    importable: payload.importable,
    imported: payload.imported,
    skipped: payload.skipped,
    failedInsert: payload.failedInsert,
    status: payload.status,
    message: payload.message,
    createdAt: new Date().toISOString(),
  };

  return `IMPORT_SOAL|${JSON.stringify(summary)}`;
}

async function writeImportBatchLog(payload: ImportBatchLogPayload) {
  const logId = `LOG-IMPOR-SOAL-${Date.now()}-${Math.floor(Math.random() * 9999)}`;
  const basePayload = {
    log_id: logId,
    user_id: payload.userID,
    violation_count: 0,
    details: buildImportBatchDetails(payload),
  };

  const first = await supabaseAdmin.from('logs').insert({
    ...basePayload,
    exam_id: 'IMPOR_SOAL',
  });
  if (!first.error) return;

  const second = await supabaseAdmin.from('logs').insert({
    ...basePayload,
    exam_id: null,
  });
  if (!second.error) return;

  console.warn('Import Soal log warning:', first.error.message, second.error.message);
}

function parseQuestionBlocks(lines: string[]): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let i = 0;
  let currentTypeFromHeader: TipeSoal = 'PG';

  while (i < lines.length) {
    const headerTypeMatch = lines[i].match(/^TIPE\s+SOAL\s*:\s*(.+)$/i);
    if (headerTypeMatch) {
      const resolvedType = resolveTypeHint(headerTypeMatch[1]);
      if (resolvedType) currentTypeFromHeader = resolvedType;
      i++;
      continue;
    }

    const start = lines[i].match(/^SOAL(?:\s+NOMOR)?\s+(\d+)/i);
    if (!start) {
      i++;
      continue;
    }

    const nomor = Number.parseInt(start[1], 10) || blocks.length + 1;
    i++;

    let tipe: TipeSoal = currentTypeFromHeader;
    let point: number | null = null;
    let content = '';
    let imageUrl = '';
    let kunci = '';
    const opsiBesar: Record<string, string> = {};
    const opsiKecil: Record<string, string> = {};
    let inContent = true;

    while (i < lines.length && !/^SOAL(?:\s+NOMOR)?\s+\d+/i.test(lines[i])) {
      const line = lines[i].trim();
      if (!line) {
        i++;
        continue;
      }

      const nextHeaderTypeMatch = line.match(/^TIPE\s+SOAL\s*:\s*(.+)$/i);
      if (nextHeaderTypeMatch) {
        const resolvedType = resolveTypeHint(nextHeaderTypeMatch[1]);
        if (resolvedType) {
          tipe = resolvedType;
          currentTypeFromHeader = resolvedType;
        }
        inContent = false;
        i++;
        continue;
      }

      const tipeMatch = line.match(/^Tipe\s*:\s*(.+)$/i);
      if (tipeMatch) {
        tipe = resolveTypeHint(tipeMatch[1]) || tipe;
        inContent = false;
        i++;
        continue;
      }

      const poinMatch = line.match(/^Poin\s*:\s*(.+)$/i);
      if (poinMatch) {
        point = parsePoint(poinMatch[1]);
        inContent = false;
        i++;
        continue;
      }

      const soalMatch = line.match(/^Soal\s*:\s*(.*)$/i);
      if (soalMatch) {
        content = soalMatch[1].trim();
        inContent = true;
        i++;
        continue;
      }

      const gambarMatch = line.match(/^Gambar\s*:\s*(.*)$/i);
      if (gambarMatch) {
        imageUrl = gambarMatch[1].trim();
        inContent = false;
        i++;
        continue;
      }

      const kunciMatch = line.match(/^Kunci\s*:\s*(.*)$/i);
      if (kunciMatch) {
        kunci = kunciMatch[1].trim();
        inContent = false;
        i++;
        continue;
      }

      const opsiBesarMatch = line.match(/^([A-E])[\.:\)\-]\s*(.+)$/);
      if (opsiBesarMatch) {
        opsiBesar[opsiBesarMatch[1]] = opsiBesarMatch[2].trim();
        inContent = false;
        i++;
        continue;
      }

      const opsiKecilMatch = line.match(/^([a-e])[\.:\)\-]\s*(.+)$/);
      if (opsiKecilMatch) {
        opsiKecil[opsiKecilMatch[1]] = opsiKecilMatch[2].trim();
        inContent = false;
        i++;
        continue;
      }

      if (inContent) {
        content = content ? `${content}\n${line}` : line;
      }

      i++;
    }

    if (content.trim()) {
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

function buildQuestion(block: ParsedBlock, subject: string, kelas: string): { data?: InsertPayload; error?: string; warning?: string } {
  const warnings: string[] = [];
  const resolvedPoint = block.point && block.point > 0 ? block.point : DEFAULT_IMPORT_POINT;
  if (!block.point || block.point <= 0) {
    warnings.push(`poin kosong, otomatis pakai default ${DEFAULT_IMPORT_POINT}`);
  }

  const optionsBesarByLetter: Record<string, string> = {};
  ['A', 'B', 'C', 'D', 'E'].forEach((letter) => {
    if (block.opsiBesar[letter]) optionsBesarByLetter[letter] = block.opsiBesar[letter];
  });

  const base: Omit<InsertPayload, 'options' | 'correct_answer'> = {
    type: block.tipe,
    subject,
    kelas,
    content: block.content.replace(/\n/g, '<br>'),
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
    const options = ['A', 'B', 'C', 'D', 'E']
      .map((letter) => optionsBesarByLetter[letter] || '')
      .filter(Boolean);

    if (options.length < 2) return { error: 'minimal 2 opsi A-E harus diisi.' };

    if (block.tipe === 'PG') {
      const keyLetter = block.kunci.trim().toUpperCase();
      let correctAnswer = optionsBesarByLetter[keyLetter] || block.kunci.trim();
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
    const correctArray = rawKeys
      .map((key) => optionsBesarByLetter[key.toUpperCase()] || key)
      .filter(Boolean);
    if (correctArray.length === 0) {
      warnings.push('kunci PG_KOMPLEKS kosong, wajib diisi manual di Bank Soal');
    }

    return {
      data: { ...base, options, correct_answer: JSON.stringify(correctArray) },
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

function summarizeValidation(
  blocks: ParsedBlock[],
  subject: string,
  kelas: string,
  existingSignatures: Map<string, string[]>,
) {
  const validItems: ValidatedQuestion[] = [];
  const errors: string[] = [];
  const details: QuestionDetail[] = [];
  const seenFileSignatures = new Map<string, number>();
  let valid = 0;
  let invalid = 0;
  let duplicate = 0;

  for (const block of blocks) {
    const built = buildQuestion(block, subject, kelas);
    const content = block.content.replace(/\s+/g, ' ').trim().slice(0, 110);
    if (!built.data) {
      const message = built.error || 'format tidak valid.';
      errors.push(`Soal ${block.nomor}: ${message}`);
      invalid++;
      details.push({
        nomor: block.nomor,
        tipe: block.tipe,
        point: block.point,
        content,
        status: 'invalid',
        message,
      });
      continue;
    }

    const resolvedPoint = built.data.point;
    valid++;
    const signature = buildInsertPayloadSignature(built.data);
    const fileDuplicateWith = seenFileSignatures.get(signature);
    if (fileDuplicateWith !== undefined) {
      duplicate++;
      details.push({
        nomor: block.nomor,
        tipe: block.tipe,
        point: resolvedPoint,
        content,
        status: 'duplicate',
        message: `Duplikat dengan Soal ${fileDuplicateWith} pada file impor.`,
      });
      continue;
    }

    seenFileSignatures.set(signature, block.nomor);

    const existingIds = existingSignatures.get(signature) || [];
    if (existingIds.length > 0) {
      duplicate++;
      details.push({
        nomor: block.nomor,
        tipe: block.tipe,
        point: resolvedPoint,
        content,
        status: 'duplicate',
        message: `Duplikat dengan bank soal existing (${existingIds[0]}).`,
      });
      continue;
    }

    const detailIndex = details.push({
      nomor: block.nomor,
      tipe: block.tipe,
      point: resolvedPoint,
      content,
      status: 'valid',
      message: built.warning ? `Siap diimpor. Catatan: ${built.warning}.` : 'Siap diimpor.',
    }) - 1;

    validItems.push({ block, data: built.data, detailIndex });
  }

  const preview: PreviewQuestion[] = validItems.slice(0, 10).map(({ block, data }) => ({
    nomor: block.nomor,
    tipe: block.tipe,
    point: data.point,
    content: block.content.replace(/\s+/g, ' ').trim().slice(0, 110),
  }));

  return {
    total: blocks.length,
    valid,
    invalid,
    duplicate,
    importable: validItems.length,
    validItems,
    preview,
    details,
    errors,
  };
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const userID = String(formData.get('userID') || '').trim();
    const token = String(formData.get('token') || '').trim();
    const subject = String(formData.get('subject') || '').trim();
    const kelas = String(formData.get('kelas') || '').trim();
    const file = formData.get('file') as File | null;
    const mode = String(formData.get('mode') || 'import').trim().toLowerCase() === 'validate'
      ? 'validate'
      : 'import';

    const role = await verifySession(userID, token);
    if (!role) return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    if (!file) return NextResponse.json({ success: false, message: 'File soal tidak ditemukan.' });
    if (!subject) return NextResponse.json({ success: false, message: 'Mata pelajaran wajib diisi.' });
    if (!kelas) return NextResponse.json({ success: false, message: 'Kelas wajib diisi.' });

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await mammoth.extractRawText({ buffer });
    const lines = result.value
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const blocks = parseQuestionBlocks(lines);
    if (blocks.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Format dokumen tidak sesuai. Gunakan Template Soal Universal.',
      });
    }

    const existingSignatures = await loadExistingSignatureMap(subject, kelas);
    const summary = summarizeValidation(blocks, subject, kelas, existingSignatures);

    if (mode === 'validate') {
      const validateMessage = summary.importable > 0
        ? `Validasi selesai. ${summary.importable} soal siap disimpan.`
        : summary.duplicate > 0 && summary.invalid === 0
          ? 'Validasi selesai. Semua soal terdeteksi duplikat.'
          : 'Validasi selesai, namun belum ada soal yang valid untuk disimpan.';

      return NextResponse.json({
        success: true,
        mode,
        message: validateMessage,
        total: summary.total,
        valid: summary.valid,
        invalid: summary.invalid,
        duplicate: summary.duplicate,
        importable: summary.importable,
        canImport: summary.importable > 0,
        preview: summary.preview,
        details: summary.details,
        errors: summary.errors,
      });
    }

    let imported = 0;
    let failedInsert = 0;
    const errors = [...summary.errors];
    const details = summary.details.map((item) => ({ ...item }));

    for (const item of summary.validItems) {
      const bankId = `BNK-${Date.now()}-${Math.floor(Math.random() * 99999)}`;
      const { error } = await supabaseAdmin.from('question_bank').insert({
        bank_id: bankId,
        subject: item.data.subject,
        kelas: item.data.kelas,
        type: item.data.type,
        content: item.data.content,
        image_url: item.data.image_url || '',
        options: item.data.options,
        correct_answer: item.data.correct_answer,
        is_required: item.data.is_required,
        point: item.data.point,
        tags: item.data.tags,
        created_by: userID,
      });

      if (error) {
        failedInsert++;
        const message = `gagal simpan (${error.message}).`;
        errors.push(`Soal ${item.block.nomor}: ${message}`);
        details[item.detailIndex] = {
          ...details[item.detailIndex],
          status: 'failed',
          message,
        };
      } else {
        imported++;
        details[item.detailIndex] = {
          ...details[item.detailIndex],
          status: 'imported',
          message: 'Berhasil disimpan.',
        };
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const skipped = summary.invalid + summary.duplicate + failedInsert;
    const fileName = String(file.name || '').trim() || 'template-soal.docx';

    if (imported === 0) {
      const message = summary.importable === 0
        ? 'Tidak ada soal baru untuk diimpor. Semua soal duplikat atau tidak valid.'
        : 'Tidak ada soal yang berhasil diimpor. Periksa format template.';

      await writeImportBatchLog({
        userID,
        subject,
        kelas,
        fileName,
        total: summary.total,
        valid: summary.valid,
        invalid: summary.invalid,
        duplicate: summary.duplicate,
        importable: summary.importable,
        imported,
        skipped,
        failedInsert,
        status: summary.importable === 0 ? 'no_new_question' : 'failed',
        message,
      });

      return NextResponse.json({
        success: false,
        message,
        mode,
        total: summary.total,
        valid: summary.valid,
        invalid: summary.invalid,
        duplicate: summary.duplicate,
        importable: summary.importable,
        canImport: false,
        preview: summary.preview,
        details,
        imported,
        skipped,
        errors,
      });
    }

    const successMessage = `Impor selesai. ${imported} soal berhasil disimpan.`;
    await writeImportBatchLog({
      userID,
      subject,
      kelas,
      fileName,
      total: summary.total,
      valid: summary.valid,
      invalid: summary.invalid,
      duplicate: summary.duplicate,
      importable: summary.importable,
      imported,
      skipped,
      failedInsert,
      status: 'success',
      message: successMessage,
    });

    return NextResponse.json({
      success: true,
      mode,
      total: summary.total,
      valid: summary.valid,
      invalid: summary.invalid,
      duplicate: summary.duplicate,
      importable: summary.importable,
      canImport: imported > 0,
      preview: summary.preview,
      details,
      imported,
      skipped,
      errors,
    });
  } catch (err) {
    console.error('Import Soal error:', err);
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` });
  }
}
