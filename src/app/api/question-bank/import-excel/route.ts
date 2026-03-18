// src/app/api/question-bank/import-excel/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifySession(userID: string, token: string) {
  const { data: users } = await supabaseAdmin
    .from('users').select('role, session_token, is_active')
    .eq('user_id', userID).limit(1);
  if (!users?.length) return null;
  const u = users[0];
  if (u.session_token !== token || !u.is_active || u.role === 'Siswa') return null;
  return u.role as string;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, rows, sheetType } = body;

    const role = await verifySession(userID, token);
    if (!role) return NextResponse.json({ success: false, message: 'Akses ditolak.' });

    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ success: false, message: 'Tidak ada data soal.' });
    }

    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const row of rows) {
      try {
        if (!row.subject || !row.kelas || !row.content) {
          skipped++;
          errors.push(`Baris dilewati: subject/kelas/content kosong`);
          continue;
        }

        let options: unknown[] = [];
        let correctAnswer = '';
        const type = sheetType;

        if (type === 'PG' || type === 'PG_KOMPLEKS') {
          options = [
            row.opsi_a, row.opsi_b, row.opsi_c, row.opsi_d, row.opsi_e
          ].filter(Boolean);
          // Konversi huruf ke teks opsi
          if (row.kunci) {
            const letters = ['A','B','C','D','E'];
            if (type === 'PG') {
              const idx = letters.indexOf(String(row.kunci).trim().toUpperCase());
              correctAnswer = idx >= 0 && options[idx] ? String(options[idx]) : String(row.kunci);
            } else {
              // PG_KOMPLEKS: kunci seperti "A,C,E"
              correctAnswer = String(row.kunci).trim();
            }
          }
        }

        else if (type === 'BS') {
          options = [
            row.pernyataan_1, row.pernyataan_2, row.pernyataan_3,
            row.pernyataan_4, row.pernyataan_5
          ].filter(Boolean);
          correctAnswer = String(row.kunci || '');
        }

        else if (type === 'JODOH') {
          try {
            const pairRaw = row.pasangan || row['pasangan_json_array'] || row['pairs'] || '[]';
            const pairs = JSON.parse(String(pairRaw));
            options = Array.isArray(pairs) ? pairs : [];
            correctAnswer = 'Auto-Check';
          } catch {
            skipped++;
            errors.push(`Baris JODOH: format JSON pasangan tidak valid`);
            continue;
          }
        }

        else if (type === 'Esai') {
          options = [];
          correctAnswer = '';
        }

        const bankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 99999);

        const { error } = await supabaseAdmin.from('question_bank').insert({
          bank_id: bankId,
          subject: String(row.subject).trim(),
          kelas: String(row.kelas).trim(),
          type,
          content: String(row.content).trim(),
          image_url: '',
          options,
          correct_answer: correctAnswer,
          is_required: true,
          point: parseFloat(String(row.point || 10)) || 10,
          tags: [],
          created_by: userID,
        });

        if (error) {
          skipped++;
          errors.push(`Gagal simpan: ${error.message}`);
        } else {
          imported++;
        }

        await new Promise(r => setTimeout(r, 10));
      } catch (e) {
        skipped++;
        errors.push(`Error baris: ${String(e)}`);
      }
    }

    return NextResponse.json({ success: true, imported, skipped, errors });
  } catch (err) {
    return NextResponse.json({ success: false, message: String(err) });
  }
}