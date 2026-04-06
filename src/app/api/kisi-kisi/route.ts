import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope, filterRowsByGuruScope } from '@/lib/guru-scope';
import { matchesClassFilter, toJenjangClassLabel } from '@/lib/class-utils';

type KisiKisiRow = {
  kisi_id: string;
  subject: string;
  kelas: string;
  tujuan_pembelajaran: string;
  materi_pokok: string;
  indikator_soal: string;
  soal: string;
  opsi_jawaban: string;
  kunci_jawaban: string;
  level_kognitif: string;
  bentuk_soal: string;
  nomor_soal: string;
  bobot: number;
  catatan: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
};

type KisiKisiResponseRow = KisiKisiRow & {
  created_by_name: string;
};

async function verifyTeacherOrAdmin(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
}

function normalizeText(raw: unknown): string {
  return String(raw || '').trim();
}

function parseBobot(raw: unknown): number | null {
  const parsed = parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function nowIso() {
  return new Date().toISOString();
}

function generateKisiId() {
  return `KISI-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
}

function kepalaSekolahReadOnlyMessage() {
  return 'Role Kepala Sekolah hanya dapat melihat data Administrasi Soal hasil input Guru.';
}

function mapKisiSchemaError(message: string): string {
  const text = String(message || '').toLowerCase();
  if (text.includes('relation') && text.includes('kisi_kisi') && text.includes('does not exist')) {
    return 'Tabel kisi_kisi belum dibuat. Jalankan migrasi database `002_kisi_kisi.sql` terlebih dahulu.';
  }
  if (text.includes('column') && text.includes('does not exist')) {
    return 'Struktur tabel kisi_kisi belum terbaru. Jalankan migrasi `003_kisi_kisi_add_question_fields.sql`.';
  }
  return message;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID') || '';
  const token = searchParams.get('token') || '';
  const subject = searchParams.get('subject') || '';
  const kelas = searchParams.get('kelas') || '';

  const user = await verifyTeacherOrAdmin(userID, token);
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  let query = supabaseAdmin.from('kisi_kisi').select('*').order('updated_at', { ascending: false }) as any;
  if (subject) query = query.ilike('subject', `%${subject}%`);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: mapKisiSchemaError(error.message) }, { status: 500 });
  }

  let rows = (data || []) as KisiKisiRow[];
  if (user.role === 'Guru') {
    rows = filterRowsByGuruScope(rows, user.kelas || '', row => row.subject, row => row.kelas) as KisiKisiRow[];
  } else if (user.role === 'Kepala Sekolah') {
    const { data: guruUsers, error: guruError } = await supabaseAdmin
      .from('users')
      .select('user_id')
      .eq('role', 'Guru');
    if (guruError) {
      return NextResponse.json({ error: `Gagal membaca data guru: ${guruError.message}` }, { status: 500 });
    }
    const guruIds = new Set((guruUsers || []).map(row => normalizeText((row as { user_id?: string }).user_id)));
    rows = rows.filter(row => guruIds.has(normalizeText(row.created_by)));
  }
  if (kelas) {
    rows = rows.filter((row) => matchesClassFilter(row.kelas, kelas));
  }

  const creatorIds = Array.from(
    new Set(rows.map((row) => normalizeText(row.created_by)).filter(Boolean))
  );
  const creatorNameMap = new Map<string, string>();
  if (creatorIds.length > 0) {
    const { data: creatorUsers, error: creatorUsersError } = await supabaseAdmin
      .from('users')
      .select('user_id, nama')
      .in('user_id', creatorIds);
    if (creatorUsersError) {
      return NextResponse.json({ error: `Gagal memuat nama penginput: ${creatorUsersError.message}` }, { status: 500 });
    }
    for (const row of creatorUsers || []) {
      const userId = normalizeText((row as { user_id?: string }).user_id);
      const fullName = normalizeText((row as { nama?: string }).nama);
      if (userId && fullName) {
        creatorNameMap.set(userId, fullName);
      }
    }
  }

  const responseRows: KisiKisiResponseRow[] = rows.map((row) => {
    const creatorId = normalizeText(row.created_by);
    return {
      ...row,
      kelas: toJenjangClassLabel(row.kelas),
      created_by_name: creatorNameMap.get(creatorId) || creatorId || '-',
    };
  });

  return NextResponse.json(responseRows);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      userID,
      token,
      subject,
      kelas,
      tujuanPembelajaran,
      materiPokok,
      indikatorSoal,
      soal,
      opsiJawaban,
      kunciJawaban,
      levelKognitif,
      bentukSoal,
      nomorSoal,
      bobot,
      catatan,
    } = body;

    const user = await verifyTeacherOrAdmin(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }
    if (user.role === 'Kepala Sekolah') {
      return NextResponse.json({ success: false, message: kepalaSekolahReadOnlyMessage() });
    }

    const cleanSubject = normalizeText(subject);
    const cleanKelas = toJenjangClassLabel(kelas);
    const cleanTujuan = normalizeText(tujuanPembelajaran);
    const cleanMateri = normalizeText(materiPokok);
    const cleanIndikator = normalizeText(indikatorSoal);
    const cleanSoal = normalizeText(soal);
    const cleanOpsi = normalizeText(opsiJawaban);
    const cleanKunci = normalizeText(kunciJawaban);
    const parsedBobot = parseBobot(bobot);

    if (!cleanSubject || !cleanKelas || !cleanTujuan || !cleanMateri || !cleanIndikator || !cleanSoal) {
      return NextResponse.json({ success: false, message: 'Subject, kelas, tujuan, materi, indikator, dan soal wajib diisi.' });
    }
    if (parsedBobot === null) {
      return NextResponse.json({ success: false, message: 'Bobot harus angka >= 0.' });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', cleanSubject, cleanKelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Mapel/kelas di luar assignment Anda.' });
    }

    const now = nowIso();
    const payload = {
      kisi_id: generateKisiId(),
      subject: cleanSubject,
      kelas: cleanKelas,
      tujuan_pembelajaran: cleanTujuan,
      materi_pokok: cleanMateri,
      indikator_soal: cleanIndikator,
      soal: cleanSoal,
      opsi_jawaban: cleanOpsi,
      kunci_jawaban: cleanKunci,
      level_kognitif: normalizeText(levelKognitif) || '-',
      bentuk_soal: normalizeText(bentukSoal) || '-',
      nomor_soal: normalizeText(nomorSoal) || '-',
      bobot: parsedBobot,
      catatan: normalizeText(catatan),
      created_by: user.user_id,
      updated_by: user.user_id,
      created_at: now,
      updated_at: now,
    };

    const { error } = await supabaseAdmin.from('kisi_kisi').insert(payload);
    if (error) {
      return NextResponse.json({ success: false, message: `Gagal menyimpan: ${mapKisiSchemaError(error.message)}` });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      userID,
      token,
      kisiId,
      subject,
      kelas,
      tujuanPembelajaran,
      materiPokok,
      indikatorSoal,
      soal,
      opsiJawaban,
      kunciJawaban,
      levelKognitif,
      bentukSoal,
      nomorSoal,
      bobot,
      catatan,
    } = body;

    const user = await verifyTeacherOrAdmin(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }
    if (user.role === 'Kepala Sekolah') {
      return NextResponse.json({ success: false, message: kepalaSekolahReadOnlyMessage() });
    }

    const cleanKisiId = normalizeText(kisiId);
    if (!cleanKisiId) {
      return NextResponse.json({ success: false, message: 'kisiId wajib diisi.' });
    }

    const { data: existing } = await supabaseAdmin
      .from('kisi_kisi')
      .select('kisi_id, subject, kelas, soal, opsi_jawaban, kunci_jawaban, created_by')
      .eq('kisi_id', cleanKisiId)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Data kisi-kisi tidak ditemukan.' });
    }

    if (user.role === 'Guru') {
      if (!canGuruAccessScope(user.kelas || '', existing.subject, existing.kelas)) {
        return NextResponse.json({ success: false, message: 'Akses ditolak. Kisi-kisi ini bukan assignment Anda.' });
      }
      if (normalizeText(existing.created_by) !== user.user_id) {
        return NextResponse.json({ success: false, message: 'Guru hanya dapat mengubah kisi-kisi yang dibuat sendiri.' });
      }
    }

    const cleanSubject = normalizeText(subject) || normalizeText(existing.subject);
    const cleanKelas = toJenjangClassLabel(normalizeText(kelas) || normalizeText(existing.kelas));
    const cleanTujuan = normalizeText(tujuanPembelajaran);
    const cleanMateri = normalizeText(materiPokok);
    const cleanIndikator = normalizeText(indikatorSoal);
    const cleanSoal = normalizeText(soal) || normalizeText(existing.soal);
    const cleanOpsi = normalizeText(opsiJawaban) || normalizeText(existing.opsi_jawaban);
    const cleanKunci = normalizeText(kunciJawaban) || normalizeText(existing.kunci_jawaban);
    const parsedBobot = parseBobot(bobot);

    if (!cleanSubject || !cleanKelas || !cleanTujuan || !cleanMateri || !cleanIndikator || !cleanSoal) {
      return NextResponse.json({ success: false, message: 'Subject, kelas, tujuan, materi, indikator, dan soal wajib diisi.' });
    }
    if (parsedBobot === null) {
      return NextResponse.json({ success: false, message: 'Bobot harus angka >= 0.' });
    }
    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', cleanSubject, cleanKelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Mapel/kelas di luar assignment Anda.' });
    }

    const { error } = await supabaseAdmin
      .from('kisi_kisi')
      .update({
        subject: cleanSubject,
        kelas: cleanKelas,
        tujuan_pembelajaran: cleanTujuan,
        materi_pokok: cleanMateri,
        indikator_soal: cleanIndikator,
        soal: cleanSoal,
        opsi_jawaban: cleanOpsi,
        kunci_jawaban: cleanKunci,
        level_kognitif: normalizeText(levelKognitif) || '-',
        bentuk_soal: normalizeText(bentukSoal) || '-',
        nomor_soal: normalizeText(nomorSoal) || '-',
        bobot: parsedBobot,
        catatan: normalizeText(catatan),
        updated_by: user.user_id,
        updated_at: nowIso(),
      })
      .eq('kisi_id', cleanKisiId);

    if (error) {
      return NextResponse.json({ success: false, message: `Gagal update: ${mapKisiSchemaError(error.message)}` });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = normalizeText(body.userID);
    const token = normalizeText(body.token);
    const kisiId = normalizeText(body.kisiId);

    const user = await verifyTeacherOrAdmin(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }
    if (user.role === 'Kepala Sekolah') {
      return NextResponse.json({ success: false, message: kepalaSekolahReadOnlyMessage() });
    }
    if (!kisiId) {
      return NextResponse.json({ success: false, message: 'kisiId wajib diisi.' });
    }

    const { data: existing } = await supabaseAdmin
      .from('kisi_kisi')
      .select('kisi_id, subject, kelas, created_by')
      .eq('kisi_id', kisiId)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Data kisi-kisi tidak ditemukan.' });
    }

    if (user.role === 'Guru') {
      if (!canGuruAccessScope(user.kelas || '', existing.subject, existing.kelas)) {
        return NextResponse.json({ success: false, message: 'Akses ditolak. Kisi-kisi ini bukan assignment Anda.' });
      }
      if (normalizeText(existing.created_by) !== user.user_id) {
        return NextResponse.json({ success: false, message: 'Guru hanya dapat menghapus kisi-kisi yang dibuat sendiri.' });
      }
    }

    const { error } = await supabaseAdmin
      .from('kisi_kisi')
      .delete()
      .eq('kisi_id', kisiId);
    if (error) {
      return NextResponse.json({ success: false, message: `Gagal menghapus: ${mapKisiSchemaError(error.message)}` });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}
