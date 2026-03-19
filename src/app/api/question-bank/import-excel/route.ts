// src/app/api/question-bank/import-excel/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifySession(userID: string, token: string) {
  if (!userID || !token) return null;
  const { data: users } = await supabaseAdmin
    .from('users')
    .select('role, session_token, is_active')
    .eq('user_id', userID)
    .limit(1);
  if (!users || users.length === 0) return null;
  const u = users[0];
  if (u.session_token !== token || !u.is_active || u.role === 'Siswa') return null;
  return u.role as string;
}

// Parse sheet PG / PG_KOMPLEKS
function parsePG(rows: Record<string, string>[], type: 'PG' | 'PG_KOMPLEKS') {
  return rows.map(row => {
    const options = ['A', 'B', 'C', 'D', 'E']
      .map(l => (row[`OPSI_${l}`] || '').trim())
      .filter(Boolean);

    let correct = (row['KUNCI'] || '').trim();
    if (type === 'PG_KOMPLEKS') {
      // "A,C" → array teks opsi
      correct = JSON.stringify(
        correct.split(',').map(l => {
          const idx = ['A','B','C','D','E'].indexOf(l.trim().toUpperCase());
          return idx >= 0 && options[idx] ? options[idx] : l.trim();
        }).filter(Boolean)
      );
    }

    return {
      type,
      subject: (row['SUBJECT'] || '').trim(),
      kelas: (row['KELAS'] || '').trim(),
      content: (row['CONTENT'] || '').trim(),
      options,
      correct_answer: correct,
      is_required: true,
      point: parseFloat(row['POINT'] || '10') || 10,
      tags: [],
    };
  }).filter(r => r.content && r.subject && r.kelas && r.options.length >= 2);
}

// Parse sheet BS
function parseBS(rows: Record<string, string>[]) {
  return rows.map(row => {
    const pernyataan = [1,2,3,4,5]
      .map(n => (row[`PERNYATAAN_${n}`] || '').trim())
      .filter(Boolean);

    // Kunci: {"0":"Benar","1":"Salah",...}
    let correct = (row['KUNCI'] || '').trim();
    if (!correct && pernyataan.length > 0) correct = '{}';

    return {
      type: 'BS' as const,
      subject: (row['SUBJECT'] || '').trim(),
      kelas: (row['KELAS'] || '').trim(),
      content: (row['CONTENT'] || '').trim(),
      options: pernyataan,
      correct_answer: correct,
      is_required: true,
      point: parseFloat(row['POINT'] || '10') || 10,
      tags: [],
    };
  }).filter(r => r.content && r.subject && r.kelas && r.options.length >= 2);
}

// Parse sheet JODOH — FORMAT BARU: kolom PERTANYAAN_1..8 & JAWABAN_1..8
function parseJODOH(rows: Record<string, string>[]) {
  return rows.map(row => {
    // Kumpulkan pasangan dari kolom PERTANYAAN_n + JAWABAN_n
    const pairs: { q: string; a: string }[] = [];
    for (let n = 1; n <= 8; n++) {
      const q = (row[`PERTANYAAN_${n}`] || '').trim();
      const a = (row[`JAWABAN_${n}`] || '').trim();
      if (q && a) pairs.push({ q, a });
    }

    // Fallback: jika masih pakai format lama kolom PASANGAN (JSON ARRAY)
    if (pairs.length === 0) {
      const raw = (row['PASANGAN (JSON ARRAY)'] || row['PASANGAN'] || '').trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) parsed.forEach((p: {q:string;a:string}) => {
            if (p.q && p.a) pairs.push({ q: String(p.q), a: String(p.a) });
          });
        } catch { /* skip */ }
      }
    }

    return {
      type: 'JODOH' as const,
      subject: (row['SUBJECT'] || '').trim(),
      kelas: (row['KELAS'] || '').trim(),
      content: (row['CONTENT'] || '').trim(),
      options: pairs,                   // array of {q, a}
      correct_answer: 'Auto-Check',
      is_required: true,
      point: parseFloat(row['POINT'] || '10') || 10,
      tags: [],
    };
  }).filter(r => r.content && r.subject && r.kelas && r.options.length >= 3);
}

// Parse sheet ESAI
function parseEsai(rows: Record<string, string>[]) {
  return rows.map(row => ({
    type: 'Esai' as const,
    subject: (row['SUBJECT'] || '').trim(),
    kelas: (row['KELAS'] || '').trim(),
    content: (row['CONTENT'] || '').trim(),
    options: [],
    correct_answer: '',
    is_required: false,
    point: parseFloat(row['POINT'] || '10') || 10,
    tags: [],
  })).filter(r => r.content && r.subject && r.kelas);
}

// Baca Excel pakai SheetJS (pure JS, no native deps)
async function readExcel(buffer: ArrayBuffer): Promise<Record<string, Record<string, string>[]>> {
  // Dynamic import SheetJS dari node_modules
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buffer, { type: 'array' });
  const result: Record<string, Record<string, string>[]> = {};

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    // Ambil data mulai baris header (skip baris judul & petunjuk)
    const raw: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

    // Cari baris header (baris yang ada kolom NO, SUBJECT, KELAS, CONTENT)
    let headerRow = -1;
    for (let i = 0; i < raw.length; i++) {
      const row = raw[i] as string[];
      const rowStr = row.map(c => String(c || '').toUpperCase());
      if (rowStr.includes('NO') && rowStr.includes('SUBJECT') && rowStr.includes('KELAS') && rowStr.includes('CONTENT')) {
        headerRow = i;
        break;
      }
    }
    if (headerRow < 0) continue;

    const headers = (raw[headerRow] as string[]).map(h => String(h || '').trim().toUpperCase());
    const dataRows: Record<string, string>[] = [];

    for (let i = headerRow + 1; i < raw.length; i++) {
      const row = raw[i] as string[];
      // Skip baris sub-label dan baris kosong
      const no = String(row[headers.indexOf('NO')] || '').trim();
      if (!no || isNaN(Number(no))) continue;

      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = String(row[idx] || '').trim();
      });
      dataRows.push(obj);
    }

    // Normalize sheet name key
    const key = sheetName
      .replace(/[^A-Z_]/gi, '_')
      .replace(/_{2,}/g, '_')
      .replace(/^_|_$/g, '')
      .toUpperCase();
    result[key] = dataRows;
  }

  return result;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const userID = formData.get('userID') as string;
    const token = formData.get('token') as string;
    const sheetTypesRaw = formData.get('sheetTypes') as string;
    const file = formData.get('file') as File | null;

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    if (!file) {
      return NextResponse.json({ success: false, message: 'File Excel tidak ditemukan.' });
    }

    const sheetTypes: string[] = sheetTypesRaw ? JSON.parse(sheetTypesRaw) : ['PG'];
    const buffer = await file.arrayBuffer();
    const sheets = await readExcel(buffer);

    // Map tipe soal ke nama sheet yang mungkin muncul
    const SHEET_MAP: Record<string, string[]> = {
      PG:          ['PG', '_PG', 'PG_'],
      PG_KOMPLEKS: ['PG_KOMPLEKS', 'PG_KOMPLEK', 'PGKOMPLEKS'],
      BS:          ['BS', '_BS', 'BS_'],
      JODOH:       ['JODOH', '_JODOH'],
      Esai:        ['ESAI', '_ESAI', 'ESAI_'],
    };

    type QuestionRow = {
      type: string;
      subject: string;
      kelas: string;
      content: string;
      options: unknown[];
      correct_answer: string;
      is_required: boolean;
      point: number;
      tags: string[];
    };

    let allQuestions: QuestionRow[] = [];
    const errors: string[] = [];

    for (const tipe of sheetTypes) {
      const aliases = SHEET_MAP[tipe] || [tipe.toUpperCase()];
      let rows: Record<string, string>[] = [];

      // Cari sheet yang cocok
      for (const alias of aliases) {
        const found = Object.keys(sheets).find(k => k.includes(alias));
        if (found && sheets[found].length > 0) {
          rows = sheets[found];
          break;
        }
      }

      if (rows.length === 0) {
        errors.push(`Sheet ${tipe}: tidak ditemukan atau kosong.`);
        continue;
      }

      let parsed: QuestionRow[] = [];
      try {
        if (tipe === 'PG')          parsed = parsePG(rows, 'PG');
        else if (tipe === 'PG_KOMPLEKS') parsed = parsePG(rows, 'PG_KOMPLEKS');
        else if (tipe === 'BS')     parsed = parseBS(rows);
        else if (tipe === 'JODOH') parsed = parseJODOH(rows);
        else if (tipe === 'Esai')  parsed = parseEsai(rows);
      } catch (e) {
        errors.push(`Sheet ${tipe}: error parsing — ${String(e)}`);
        continue;
      }

      if (parsed.length === 0) {
        errors.push(`Sheet ${tipe}: tidak ada data valid (cek kolom SUBJECT, KELAS, CONTENT).`);
      }
      allQuestions = allQuestions.concat(parsed);
    }

    if (allQuestions.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Tidak ada soal valid yang bisa diimport.',
        errors,
      });
    }

    // Simpan ke question_bank
    let imported = 0;
    let skipped = 0;

    for (const q of allQuestions) {
      const bankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 99999);
      const { error } = await supabaseAdmin.from('question_bank').insert({
        bank_id: bankId,
        subject: q.subject,
        kelas: q.kelas,
        type: q.type,
        content: q.content,
        image_url: '',
        options: q.options,
        correct_answer: q.correct_answer,
        is_required: q.is_required,
        point: q.point,
        tags: q.tags,
        created_by: userID,
      });

      if (error) {
        skipped++;
        errors.push(`Gagal simpan soal: ${q.content.slice(0, 40)}... — ${error.message}`);
      } else {
        imported++;
      }
      await new Promise(r => setTimeout(r, 10));
    }

    return NextResponse.json({ success: true, imported, skipped, errors });
  } catch (err) {
    console.error('Import Excel error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}