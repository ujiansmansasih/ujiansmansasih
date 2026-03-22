// src/app/api/question-bank/import-word/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import mammoth from 'mammoth';

async function verifySession(userID: string, token: string) {
  if (!userID || !token) return null;
  const uid = userID.trim();
  const tkn = token.trim();

  for (let attempt = 1; attempt <= 3; attempt++) {
    const { data: users } = await supabaseAdmin
      .from('users')
      .select('role, session_token, is_active')
      .eq('user_id', uid)
      .limit(1);

    if (users && users.length > 0) {
      const u = users[0];
      if (u.session_token === tkn && u.is_active && u.role !== 'Siswa') {
        return u.role as string;
      }
    }

    if (attempt < 3) await new Promise(r => setTimeout(r, 180 * attempt));
  }

  return null;
}

// ── Deteksi tipe soal dari header baris ───────────────────────────────
function detectTipe(line: string): string | null {
  const clean = line.replace(/[*_\\/]/g, '').toLowerCase().trim();
  if (clean.includes('pg_kompleks') || clean.includes('pg kompleks') || clean.includes('pgkompleks')) return 'PG_KOMPLEKS';
  if (clean.includes('benar') && clean.includes('salah')) return 'BS';
  if (clean.includes('bs') && (clean.includes('soal') || clean.startsWith('soal bs'))) return 'BS';
  if (clean.includes('jodoh') || clean.includes('menjodohkan')) return 'JODOH';
  if (clean.includes('esai') || clean.includes('uraian') || clean.includes('essay')) return 'Esai';
  if (clean.includes('pg') || clean.includes('pilihan ganda')) return 'PG';
  return null;
}

// ── Parse semua soal dari array baris teks ────────────────────────────
function parseQuestions(lines: string[], subject: string, kelas: string) {
  const questions: Record<string, unknown>[] = [];
  let currentTipe: string | null = null;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    // Deteksi header tipe soal
    const tipe = detectTipe(line);
    if (tipe && (line.toLowerCase().includes('soal') || line.toLowerCase().includes(tipe.toLowerCase()))) {
      currentTipe = tipe;
      i++;
      continue;
    }

    // Deteksi nomor soal: "1." atau "1\." atau "2."
    const nomorMatch = line.match(/^(\d+)[\\.]?\s+(.+)/);
    if (nomorMatch && currentTipe) {
      let content = nomorMatch[2].trim();

      // Konten multi-baris + deteksi [GAMBAR: url]
      let imageUrl = '';
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j].trim();
        if (!next) { j++; continue; }
        // Deteksi tag gambar: [GAMBAR: https://...]
        const gambarMatch = next.match(/^\[GAMBAR:\s*(.+?)\]$/i);
        if (gambarMatch) { imageUrl = gambarMatch[1].trim(); j++; continue; }
        if (/^[A-Ea-e][.)\s]/.test(next) ||
            /^Kunci\s*:/i.test(next) ||
            /^\d+[\\.]?\s+/.test(next) ||
            detectTipe(next)) break;
        content += '\n' + next;
        j++;
      }
      i = j;

      // Kumpulkan opsi & kunci
      const opsiBesar: Record<string, string> = {};
      const opsiKecil: Record<string, string> = {};
      let kunciRaw = '';

      while (i < lines.length) {
        const ln = lines[i].trim();
        if (!ln) { i++; continue; }

        const mBesar = ln.match(/^([A-E])[.)\s]\s*(.+)/);
        if (mBesar) { opsiBesar[mBesar[1]] = mBesar[2].trim(); i++; continue; }

        const mKecil = ln.match(/^([a-e])[.)\\\s]\s*(.+)/);
        if (mKecil) { opsiKecil[mKecil[1]] = mKecil[2].trim(); i++; continue; }

        const mKunci = ln.match(/^Kunci\s*:\s*(.+)/i);
        if (mKunci) { kunciRaw = mKunci[1].trim(); i++; break; }

        if (/^\d+[\\.]?\s+/.test(ln) || detectTipe(ln)) break;
        i++;
      }

      const q = buildQuestion(currentTipe, content, opsiBesar, opsiKecil, kunciRaw, subject, kelas);
      if (q) questions.push({ ...q, image_url: imageUrl });
      continue;
    }

    i++;
  }

  return questions;
}

// ── Bangun objek soal per tipe ────────────────────────────────────────
function buildQuestion(
  tipe: string,
  content: string,
  opsiBesar: Record<string, string>,
  opsiKecil: Record<string, string>,
  kunciRaw: string,
  subject: string,
  kelas: string
): Record<string, unknown> | null {

  const base = {
    type: tipe,
    subject,
    kelas,
    content: content.replace(/\n/g, '<br>'),
    is_required: tipe !== 'Esai',
    point: 0,
    tags: [],
  };

  if (tipe === 'PG' || tipe === 'PG_KOMPLEKS') {
    const options = ['A','B','C','D','E']
      .map(h => opsiBesar[h] || '')
      .filter(Boolean);

    if (options.length < 2) return null;

    let correct_answer = '';
    if (tipe === 'PG') {
      const k = kunciRaw.trim().toUpperCase();
      const idx = ['A','B','C','D','E'].indexOf(k);
      correct_answer = idx >= 0 && options[idx] ? options[idx] : k;
    } else {
      const letters = ['A','B','C','D','E'];
      const correctArr = kunciRaw.split(',').map(l => {
        const idx = letters.indexOf(l.trim().toUpperCase());
        return idx >= 0 && options[idx] ? options[idx] : l.trim();
      }).filter(Boolean);
      correct_answer = JSON.stringify(correctArr);
    }

    return { ...base, options, correct_answer };
  }

  if (tipe === 'BS') {
    const pernyataan = ['A','B','C','D','E']
      .map(h => opsiBesar[h] || '')
      .filter(Boolean);

    if (pernyataan.length < 2) return null;

    // Parse kunci: "A.Benar, B.Benar, C.Salah"
    const kunciObj: Record<string, string> = {};
    const hurufToIdx: Record<string, number> = {A:0,B:1,C:2,D:3,E:4};
    kunciRaw.split(/[,;]\s*/).forEach(part => {
      const m = part.match(/([A-E])[.\s]*(Benar|Salah)/i);
      if (m) kunciObj[String(hurufToIdx[m[1].toUpperCase()])] = m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase();
    });

    return { ...base, options: pernyataan, correct_answer: JSON.stringify(kunciObj) };
  }

  if (tipe === 'JODOH') {
    const hurufBesar = Object.keys(opsiBesar).sort();
    const pairs: { q: string; a: string }[] = [];

    // Parse kunci: "A.b, B.a, C.c" atau "A=b, B=a"
    const pasangan: Record<string, string> = {};
    kunciRaw.split(/[,;]\s*/).forEach(part => {
      const m = part.match(/([A-E])[.=\s]+([a-e])/i);
      if (m) pasangan[m[1].toUpperCase()] = m[2].toLowerCase();
    });

    hurufBesar.forEach(huruf => {
      const pertanyaan = opsiBesar[huruf];
      const kecilKey = pasangan[huruf];
      const jawaban = kecilKey ? (opsiKecil[kecilKey] || kecilKey) : '';
      if (pertanyaan && jawaban) pairs.push({ q: pertanyaan, a: jawaban });
    });

    if (pairs.length < 3) return null;
    return { ...base, options: pairs, correct_answer: 'Auto-Check' };
  }

  if (tipe === 'Esai') {
    return { ...base, options: [], correct_answer: '' };
  }

  return null;
}

// ── POST handler ──────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const userID  = formData.get('userID')  as string;
    const token   = formData.get('token')   as string;
    const subject = formData.get('subject') as string || '';
    const kelas   = formData.get('kelas')   as string || '';
    const file    = formData.get('file')    as File | null;

    const role = await verifySession(userID, token);
    if (!role) return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    if (!file)  return NextResponse.json({ success: false, message: 'File Word tidak ditemukan.' });
    if (!subject) return NextResponse.json({ success: false, message: 'Mata pelajaran wajib diisi.' });
    if (!kelas)   return NextResponse.json({ success: false, message: 'Kelas wajib diisi.' });

    // Baca docx dengan mammoth → teks polos
    const buffer  = Buffer.from(await file.arrayBuffer());
    const result  = await mammoth.extractRawText({ buffer });
    const rawText = result.value;

    // Split ke baris, bersihkan
    const lines = rawText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0);

    // Parse soal
    const questions = parseQuestions(lines, subject, kelas);
    if (questions.length === 0) {
      return NextResponse.json({
        success: false,
        message: 'Tidak ada soal yang berhasil dibaca. Pastikan format Word sesuai panduan.',
      });
    }

    // Simpan ke question_bank
    let imported = 0;
    let skipped  = 0;
    const errors: string[] = [];

    for (const q of questions) {
      const bankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 99999);
      const { error } = await supabaseAdmin.from('question_bank').insert({
        bank_id:        bankId,
        subject:        q.subject,
        kelas:          q.kelas,
        type:           q.type,
        content:        q.content,
        image_url:      String((q as Record<string,unknown>).image_url || ''),
        options:        q.options,
        correct_answer: q.correct_answer,
        is_required:    q.is_required,
        point:          q.point,
        tags:           q.tags,
        created_by:     userID,
      });

      if (error) {
        skipped++;
        errors.push(`Gagal simpan soal: ${String(q.content).slice(0, 40)}... — ${error.message}`);
      } else {
        imported++;
      }
      await new Promise(r => setTimeout(r, 10));
    }

    return NextResponse.json({ success: true, imported, skipped, errors });
  } catch (err) {
    console.error('Import Word error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}
