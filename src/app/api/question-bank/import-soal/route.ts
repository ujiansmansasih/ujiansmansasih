// src/app/api/question-bank/import-soal/route.ts
import { NextRequest, NextResponse } from 'next/server';
import mammoth from 'mammoth';
import { verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';
import { getActiveJenisUjian } from '@/lib/jenis-ujian';
import { syncBankQuestionsToKisiKisi } from '@/lib/kisi-sync';
import { optimizeUploadedImage } from '@/lib/image-optimizer';
import {
  buildQuestion,
  htmlToImportLines,
  parseQuestionBlocks,
  type InsertPayload,
  type ParsedBlock,
  type TipeSoal,
} from '@/lib/word-import-parser';

const QUESTION_IMAGE_BUCKET = 'exam-images';
const EMBEDDED_IMAGE_MARKER_RE = /^\[\[EMBEDDED_IMAGE:(\d+)\]\]$/;

interface EmbeddedWordImage {
  buffer: Buffer;
  contentType: string;
}

function getExtensionForMime(contentType: string): string {
  const mime = String(contentType || '').toLowerCase();
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('png')) return 'png';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('bmp')) return 'bmp';
  if (mime.includes('tiff')) return 'tiff';
  if (mime.includes('avif')) return 'avif';
  return 'png';
}

async function uploadEmbeddedWordImage(
  image: EmbeddedWordImage,
  idx: number,
): Promise<{ url: string; warning?: string }> {
  const ext = getExtensionForMime(image.contentType);
  const file = new File(
    [new Uint8Array(image.buffer)],
    `word-import-${idx}.${ext}`,
    { type: image.contentType || 'image/png' },
  );

  const optimized = await optimizeUploadedImage(file, 'question');
  if (!optimized.ok) {
    return { url: '', warning: `gambar tidak dapat diproses (${optimized.message})` };
  }

  const filename = `soal-${Date.now()}-${Math.floor(Math.random() * 99999)}.${optimized.extension}`;
  const path = `questions/${filename}`;

  const { error } = await supabaseAdmin.storage
    .from(QUESTION_IMAGE_BUCKET)
    .upload(path, optimized.buffer, {
      contentType: optimized.contentType,
      cacheControl: '31536000',
      upsert: false,
    });

  if (error) {
    return { url: '', warning: `gagal upload gambar (${error.message})` };
  }

  const { data: urlData } = supabaseAdmin.storage.from(QUESTION_IMAGE_BUCKET).getPublicUrl(path);
  return { url: urlData.publicUrl };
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

  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx];
    const expectedNomor = idx + 1;
    if (block.nomor !== expectedNomor) {
      const message = `nomor soal harus berurutan (${expectedNomor}). Ditemukan: ${block.nomor}.`;
      errors.push(`Soal ${block.nomor}: ${message}`);
      invalid++;
      details.push({
        nomor: block.nomor,
        tipe: block.tipe,
        point: block.point,
        content: block.content.replace(/\s+/g, ' ').trim().slice(0, 110),
        status: 'invalid',
        message,
      });
      continue;
    }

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
    const embeddedImages: EmbeddedWordImage[] = [];
    const result = await mammoth.convertToHtml(
      { buffer },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const imgBuffer = await image.readAsBuffer();
          const idx = embeddedImages.length;
          embeddedImages.push({
            buffer: imgBuffer,
            contentType: image.contentType || 'image/png',
          });
          return { src: `[[EMBEDDED_IMAGE:${idx}]]` };
        }),
      },
    );
    const lines = htmlToImportLines(result.value);

    const blocks = parseQuestionBlocks(lines);
    if (blocks.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Format dokumen belum sesuai template. Awali soal dengan format "1 - PG" (atau "1.").',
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

    const activeJenisUjian = await getActiveJenisUjian();

    for (const item of summary.validItems) {
      let resolvedImageUrl = item.data.image_url || '';
      let imageWarning: string | undefined;

      const markerMatch = resolvedImageUrl.match(EMBEDDED_IMAGE_MARKER_RE);
      if (markerMatch) {
        const imgIdx = Number.parseInt(markerMatch[1], 10);
        const embedded = embeddedImages[imgIdx];
        if (embedded) {
          const uploaded = await uploadEmbeddedWordImage(embedded, imgIdx);
          resolvedImageUrl = uploaded.url;
          imageWarning = uploaded.warning;
        } else {
          resolvedImageUrl = '';
        }
      }

      const bankId = `BNK-${Date.now()}-${Math.floor(Math.random() * 99999)}`;
      const { error } = await supabaseAdmin.from('question_bank').insert({
        bank_id: bankId,
        subject: item.data.subject,
        kelas: item.data.kelas,
        type: item.data.type,
        content: item.data.content,
        image_url: resolvedImageUrl,
        options: item.data.options,
        correct_answer: item.data.correct_answer,
        is_required: item.data.is_required,
        point: item.data.point,
        tags: item.data.tags,
        created_by: userID,
        jenis_ujian: activeJenisUjian,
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
          message: imageWarning
            ? `Berhasil disimpan. Catatan gambar: ${imageWarning}.`
            : 'Berhasil disimpan.',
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

    await syncBankQuestionsToKisiKisi({
      subject,
      jenisUjian: activeJenisUjian,
      fallbackUserId: userID,
    });

    const successMessage = `Impor selesai. ${imported} soal berhasil disimpan dan disinkronkan ke Administrasi Soal.`;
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
