// src/app/api/question-bank/import-excel/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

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

type RawRow = {
  subject: string;
  kelas: string;
  content: string;
  opsi_a: string; opsi_b: string; opsi_c: string; opsi_d: string; opsi_e: string;
  kunci: string;
  image_url: string;
  pernyataan_1: string; pernyataan_2: string; pernyataan_3: string;
  pernyataan_4: string; pernyataan_5: string;
  // Format lama JODOH
  pasangan: string;
  // Format baru JODOH — kolom berpasangan
  pertanyaan_1: string; jawaban_1: string;
  pertanyaan_2: string; jawaban_2: string;
  pertanyaan_3: string; jawaban_3: string;
  pertanyaan_4: string; jawaban_4: string;
  pertanyaan_5: string; jawaban_5: string;
  pertanyaan_6: string; jawaban_6: string;
  pertanyaan_7: string; jawaban_7: string;
  pertanyaan_8: string; jawaban_8: string;
  point: string | number;
};

function parseRows(rows: RawRow[], sheetType: string) {
  const results = [];
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNum = i + 1;

    const subject = String(r.subject || '').trim();
    const kelas   = String(r.kelas   || '').trim();
    const content = String(r.content || '').trim();
    const point   = parseFloat(String(r.point || '10')) || 10;

    if (!content) continue;
    if (!subject) { errors.push(`Baris ${rowNum}: kolom SUBJECT kosong.`); continue; }
    if (!kelas)   { errors.push(`Baris ${rowNum}: kolom KELAS kosong.`);   continue; }

    let options: unknown = [];
    let correct_answer = '';

    if (sheetType === 'PG' || sheetType === 'PG_KOMPLEKS') {
      const opts = [r.opsi_a, r.opsi_b, r.opsi_c, r.opsi_d, r.opsi_e]
        .map(o => String(o || '').trim())
        .filter(Boolean);

      if (opts.length < 2) {
        errors.push(`Baris ${rowNum}: minimal 2 opsi jawaban.`);
        continue;
      }

      options = opts;
      const kunci = String(r.kunci || '').trim();

      if (sheetType === 'PG') {
        // Kunci bisa huruf (A-E) atau teks langsung
        const letters = ['A','B','C','D','E'];
        const idx = letters.indexOf(kunci.toUpperCase());
        correct_answer = idx >= 0 && opts[idx] ? opts[idx] : kunci;
      } else {
        // PG_KOMPLEKS: kunci "A,C" → array teks opsi
        const letters = ['A','B','C','D','E'];
        const correctArr = kunci.split(',').map(l => {
          const idx = letters.indexOf(l.trim().toUpperCase());
          return idx >= 0 && opts[idx] ? opts[idx] : l.trim();
        }).filter(Boolean);
        correct_answer = JSON.stringify(correctArr);
      }

      if (!correct_answer) {
        errors.push(`Baris ${rowNum}: kolom KUNCI kosong.`);
        continue;
      }
    }

    else if (sheetType === 'BS') {
      const pernyataan = [
        r.pernyataan_1, r.pernyataan_2, r.pernyataan_3,
        r.pernyataan_4, r.pernyataan_5,
      ].map(p => String(p || '').trim()).filter(Boolean);

      if (pernyataan.length < 2) {
        errors.push(`Baris ${rowNum}: minimal 2 pernyataan untuk soal BS.`);
        continue;
      }

      options = pernyataan;
      const kunci = String(r.kunci || '').trim();

      // Validasi format JSON kunci
      if (kunci) {
        try { JSON.parse(kunci); correct_answer = kunci; }
        catch { errors.push(`Baris ${rowNum}: format KUNCI BS tidak valid. Gunakan {"0":"Benar","1":"Salah"}`); continue; }
      } else {
        errors.push(`Baris ${rowNum}: kolom KUNCI kosong untuk soal BS.`);
        continue;
      }
    }

    else if (sheetType === 'JODOH') {
      // ── Format BARU: kolom PERTANYAAN_n + JAWABAN_n ──
      const pairs: { q: string; a: string }[] = [];
      for (let n = 1; n <= 8; n++) {
        const q = String((r as Record<string,string>)[`pertanyaan_${n}`] || '').trim();
        const a = String((r as Record<string,string>)[`jawaban_${n}`]    || '').trim();
        if (q && a) pairs.push({ q, a });
      }

      // ── Fallback format LAMA: kolom PASANGAN (JSON ARRAY) ──
      if (pairs.length === 0) {
        const raw = String(r.pasangan || '').trim();
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              parsed.forEach((p: { q: string; a: string }) => {
                if (p.q && p.a) pairs.push({ q: String(p.q), a: String(p.a) });
              });
            }
          } catch {
            errors.push(`Baris ${rowNum}: format JSON pasangan tidak valid.`);
            continue;
          }
        }
      }

      if (pairs.length < 3) {
        errors.push(`Baris ${rowNum}: minimal 3 pasangan untuk soal JODOH (ditemukan: ${pairs.length}).`);
        continue;
      }

      options = pairs;
      correct_answer = 'Auto-Check';
    }

    else if (sheetType === 'Esai') {
      options = [];
      correct_answer = '';
    }

    const image_url = String(r.image_url || '').trim();
    results.push({
      subject, kelas, content,
      type: sheetType,
      options,
      correct_answer,
      is_required: sheetType !== 'Esai',
      point,
      image_url,
      tags: [],
    });
  }

  return { results, errors };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, rows, sheetType } = body;

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ success: false, message: 'Tidak ada data baris yang dikirim.' });
    }

    if (!sheetType) {
      return NextResponse.json({ success: false, message: 'Tipe soal (sheetType) tidak ditemukan.' });
    }

    const { results, errors } = parseRows(rows as RawRow[], sheetType);

    if (results.length === 0) {
      return NextResponse.json({
        success: false,
        message: `Tidak ada soal valid di sheet ${sheetType}.`,
        errors,
      });
    }

    let imported = 0;
    let skipped = 0;

    for (const q of results) {
      const bankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 99999);
      const { error } = await supabaseAdmin.from('question_bank').insert({
        bank_id: bankId,
        subject: q.subject,
        kelas: q.kelas,
        type: q.type,
        content: q.content,
        image_url: (q as Record<string,unknown>).image_url as string || '',
        options: q.options,
        correct_answer: q.correct_answer,
        is_required: q.is_required,
        point: q.point,
        tags: q.tags,
        created_by: userID,
      });

      if (error) {
        skipped++;
        errors.push(`Gagal simpan: ${q.content.slice(0, 40)}... — ${error.message}`);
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
