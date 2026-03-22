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

function parsePoint(raw: string): number | null {
  const value = String(raw || '').trim().replace(',', '.');
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function toBenarSalah(raw: string): 'Benar' | 'Salah' {
  return raw.trim().toLowerCase() === 'benar' ? 'Benar' : 'Salah';
}

function parseQuestionBlocks(lines: string[]): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const start = lines[i].match(/^SOAL\s+(\d+)/i);
    if (!start) {
      i++;
      continue;
    }

    const nomor = Number.parseInt(start[1], 10) || blocks.length + 1;
    i++;

    let tipe: TipeSoal = 'PG';
    let point: number | null = null;
    let content = '';
    let imageUrl = '';
    let kunci = '';
    const opsiBesar: Record<string, string> = {};
    const opsiKecil: Record<string, string> = {};
    let inContent = false;

    while (i < lines.length && !/^SOAL\s+\d+/i.test(lines[i])) {
      const line = lines[i].trim();
      if (!line) {
        i++;
        continue;
      }

      const tipeMatch = line.match(/^Tipe\s*:\s*(.+)$/i);
      if (tipeMatch) {
        tipe = normalizeType(tipeMatch[1]) || 'PG';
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

function buildQuestion(block: ParsedBlock, subject: string, kelas: string): { data?: InsertPayload; error?: string } {
  if (!block.point || block.point <= 0) {
    return { error: 'poin wajib diisi dan harus lebih dari 0.' };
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
    point: block.point,
    tags: [],
  };

  if (block.tipe === 'Esai') {
    return { data: { ...base, options: [], correct_answer: block.kunci || '' } };
  }

  if (block.tipe === 'PG' || block.tipe === 'PG_KOMPLEKS') {
    const options = ['A', 'B', 'C', 'D', 'E']
      .map((letter) => optionsBesarByLetter[letter] || '')
      .filter(Boolean);

    if (options.length < 2) return { error: 'minimal 2 opsi A-E harus diisi.' };

    if (block.tipe === 'PG') {
      const keyLetter = block.kunci.trim().toUpperCase();
      const correctAnswer = optionsBesarByLetter[keyLetter] || block.kunci.trim();
      if (!correctAnswer) return { error: 'kunci jawaban PG belum diisi.' };
      return { data: { ...base, options, correct_answer: correctAnswer } };
    }

    const rawKeys = block.kunci.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
    const correctArray = rawKeys
      .map((key) => optionsBesarByLetter[key.toUpperCase()] || key)
      .filter(Boolean);
    if (correctArray.length === 0) return { error: 'kunci PG_KOMPLEKS belum valid (contoh: A,C).' };

    return { data: { ...base, options, correct_answer: JSON.stringify(correctArray) } };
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
    if (Object.keys(keyObj).length === 0) return { error: 'kunci BS belum valid (contoh: A:Benar, B:Salah).' };

    return { data: { ...base, options: statements, correct_answer: JSON.stringify(keyObj) } };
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
    }

    if (pairs.length < 2) return { error: 'format JODOH belum lengkap.' };
    return { data: { ...base, options: pairs, correct_answer: 'Auto-Check' } };
  }

  return { error: 'tipe soal tidak dikenali.' };
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const userID = String(formData.get('userID') || '').trim();
    const token = String(formData.get('token') || '').trim();
    const subject = String(formData.get('subject') || '').trim();
    const kelas = String(formData.get('kelas') || '').trim();
    const file = formData.get('file') as File | null;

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

    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const block of blocks) {
      const built = buildQuestion(block, subject, kelas);
      if (!built.data) {
        skipped++;
        errors.push(`Soal ${block.nomor}: ${built.error || 'format tidak valid.'}`);
        continue;
      }

      const bankId = `BNK-${Date.now()}-${Math.floor(Math.random() * 99999)}`;
      const { error } = await supabaseAdmin.from('question_bank').insert({
        bank_id: bankId,
        subject: built.data.subject,
        kelas: built.data.kelas,
        type: built.data.type,
        content: built.data.content,
        image_url: built.data.image_url || '',
        options: built.data.options,
        correct_answer: built.data.correct_answer,
        is_required: built.data.is_required,
        point: built.data.point,
        tags: built.data.tags,
        created_by: userID,
      });

      if (error) {
        skipped++;
        errors.push(`Soal ${block.nomor}: gagal simpan (${error.message}).`);
      } else {
        imported++;
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    if (imported === 0) {
      return NextResponse.json({
        success: false,
        message: 'Tidak ada soal yang berhasil diimpor. Periksa format template.',
        imported,
        skipped,
        errors,
      });
    }

    return NextResponse.json({ success: true, imported, skipped, errors });
  } catch (err) {
    console.error('Import Soal error:', err);
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` });
  }
}
