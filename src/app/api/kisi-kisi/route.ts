import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope, filterRowsByGuruScope } from '@/lib/guru-scope';
import { matchesClassFilter, toJenjangClassLabel } from '@/lib/class-utils';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { syncBankQuestionsToKisiKisiThrottled } from '@/lib/kisi-sync';
import { fetchAllRows } from '@/lib/supabase-pagination';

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

type QuestionBankRow = {
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  options: unknown;
  correct_answer: string;
  point: number | string | null;
  created_at: string;
};

type GuruAutoQuestionFields = {
  subject: string;
  kelas: string;
  soal: string;
  opsiJawaban: string;
  kunciJawaban: string;
  bentukSoal: string;
  nomorSoal: string;
  bobot: number;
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

function safeJsonParse(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const text = raw.trim();
  if (!text) return raw;
  try {
    return JSON.parse(text);
  } catch {
    return raw;
  }
}

function parseOptionsList(raw: unknown): unknown[] {
  const parsed = safeJsonParse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

function formatOptionChoiceLabel(index: number): string {
  if (index >= 0 && index < 26) return String.fromCharCode(65 + index);
  return String(index + 1);
}

function normalizeOptionText(raw: unknown): string {
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return normalizeText(raw);
  }

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const q = normalizeText(obj.q);
    const a = normalizeText(obj.a);
    if (q || a) {
      return q && a ? `${q} -> ${a}` : q || a;
    }
    return normalizeText(JSON.stringify(raw));
  }

  return '';
}

function formatBankOptions(optionsRaw: unknown, typeRaw: unknown): string {
  const type = normalizeText(typeRaw).toUpperCase();
  const options = parseOptionsList(optionsRaw);
  if (options.length === 0) return normalizeText(optionsRaw);

  if (type === 'JODOH') {
    const lines = options
      .map((item, index) => {
        const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const q = normalizeText(obj.q);
        const a = normalizeText(obj.a);
        if (!q && !a) return '';
        return `${index + 1}. ${q || '-'} -> ${a || '-'}`;
      })
      .filter(Boolean);
    return lines.join('\n');
  }

  if (type === 'BS') {
    const lines = options
      .map((item, index) => {
        const text = normalizeOptionText(item);
        if (!text) return '';
        return `${index + 1}. ${text}`;
      })
      .filter(Boolean);
    return lines.join('\n');
  }

  const lines = options
    .map((item, index) => {
      const text = normalizeOptionText(item);
      if (!text) return '';
      return `${formatOptionChoiceLabel(index)}. ${text}`;
    })
    .filter(Boolean);
  return lines.join('\n');
}

function formatBankCorrectAnswer(correctRaw: unknown, typeRaw: unknown): string {
  const type = normalizeText(typeRaw).toUpperCase();
  const rawText = normalizeText(correctRaw);

  if (type === 'BS') {
    const parsed = safeJsonParse(correctRaw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>)
        .map(([index, value]) => {
          const idx = Number(index);
          const label = Number.isInteger(idx) ? String(idx + 1) : index;
          const answer = normalizeText(value);
          if (!answer) return '';
          return `${label}. ${answer}`;
        })
        .filter(Boolean);
      if (entries.length > 0) return entries.join('\n');
    }
  }

  if (type === 'JODOH' && !rawText) return 'Auto-Check';
  return rawText || '-';
}

async function findQuestionBankById(bankId: string): Promise<QuestionBankRow | null> {
  const { data, error } = await supabaseAdmin
    .from('question_bank')
    .select('bank_id, subject, kelas, type, content, options, correct_answer, point, created_at')
    .eq('bank_id', bankId)
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal memuat data bank soal: ${error.message}`);
  }

  return (data || null) as QuestionBankRow | null;
}

async function resolveQuestionNumberFromBank(bankQuestion: QuestionBankRow, kelasJenjang: string): Promise<string> {
  const subject = normalizeText(bankQuestion.subject);
  if (!subject) return '-';

  const { data, error } = await supabaseAdmin
    .from('question_bank')
    .select('bank_id, subject, kelas, created_at')
    .ilike('subject', subject);

  if (error) return '-';

  const rows = (data || []) as Array<{
    bank_id: string;
    subject: string;
    kelas: string;
    created_at: string;
  }>;

  const filtered = rows
    .filter((row) => normalizeText(row.subject).toLowerCase() === subject.toLowerCase())
    .filter((row) => matchesClassFilter(row.kelas, kelasJenjang))
    .sort((a, b) => {
      const aTime = new Date(String(a.created_at || '')).getTime();
      const bTime = new Date(String(b.created_at || '')).getTime();
      const safeATime = Number.isFinite(aTime) ? aTime : 0;
      const safeBTime = Number.isFinite(bTime) ? bTime : 0;
      if (safeATime !== safeBTime) return safeATime - safeBTime;
      return normalizeText(a.bank_id).localeCompare(normalizeText(b.bank_id), 'id', { sensitivity: 'base' });
    });

  const index = filtered.findIndex((row) => normalizeText(row.bank_id) === normalizeText(bankQuestion.bank_id));
  return index >= 0 ? String(index + 1) : '-';
}

async function resolveGuruAutoQuestionFields(params: {
  bankId: string;
  selectedSubject: string;
  selectedKelas: string;
  guruScopeRaw: string;
}): Promise<{ ok: true; data: GuruAutoQuestionFields } | { ok: false; message: string }> {
  const bankId = normalizeText(params.bankId);
  if (!bankId) {
    return { ok: false, message: 'Nomor soal dari Bank Soal wajib dipilih.' };
  }

  let bankQuestion: QuestionBankRow | null = null;
  try {
    bankQuestion = await findQuestionBankById(bankId);
  } catch (err) {
    return { ok: false, message: String(err) };
  }

  if (!bankQuestion) {
    return { ok: false, message: 'Soal bank tidak ditemukan. Muat ulang lalu pilih ulang nomor soal.' };
  }

  if (!canGuruAccessScope(params.guruScopeRaw, bankQuestion.subject, bankQuestion.kelas)) {
    return { ok: false, message: 'Akses ditolak. Soal bank di luar assignment mapel/kelas Anda.' };
  }

  const selectedSubject = normalizeText(params.selectedSubject);
  if (selectedSubject && normalizeText(bankQuestion.subject).toLowerCase() !== selectedSubject.toLowerCase()) {
    return { ok: false, message: 'Nomor soal bank tidak sesuai dengan mata pelajaran yang dipilih.' };
  }

  const kelasJenjang = toJenjangClassLabel(params.selectedKelas || bankQuestion.kelas);
  if (!kelasJenjang) {
    return { ok: false, message: 'Kelas belum valid untuk pengisian kisi-kisi.' };
  }
  if (!matchesClassFilter(bankQuestion.kelas, kelasJenjang)) {
    return { ok: false, message: 'Nomor soal bank tidak sesuai dengan kelas yang dipilih.' };
  }

  const nomorSoal = await resolveQuestionNumberFromBank(bankQuestion, kelasJenjang);
  const point = Number(bankQuestion.point);
  const bobot = Number.isFinite(point) && point >= 0 ? point : 0;

  return {
    ok: true,
    data: {
      subject: normalizeText(bankQuestion.subject),
      kelas: kelasJenjang,
      soal: normalizeText(bankQuestion.content),
      opsiJawaban: formatBankOptions(bankQuestion.options, bankQuestion.type),
      kunciJawaban: formatBankCorrectAnswer(bankQuestion.correct_answer, bankQuestion.type),
      bentukSoal: normalizeText(bankQuestion.type) || '-',
      nomorSoal,
      bobot,
    },
  };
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

  const activeJenisUjian = await getActiveJenisUjian();
  await syncBankQuestionsToKisiKisiThrottled({
    subject: subject || undefined,
    jenisUjian: activeJenisUjian,
    fallbackUserId: user.user_id,
  });

  // Dorong filter jenis_ujian ke SQL + gunakan indeks (jenis_ujian, updated_at DESC, id DESC)
  const { data, error } = await fetchAllRows<KisiKisiRow & { jenis_ujian?: string }>((from, to) => {
    let query = supabaseAdmin
      .from('kisi_kisi')
      .select('id, kisi_id, subject, kelas, jenis_ujian, tujuan_pembelajaran, materi_pokok, indikator_soal, soal, opsi_jawaban, kunci_jawaban, level_kognitif, bentuk_soal, nomor_soal, bobot, catatan, created_by, updated_by, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);

    if (activeJenisUjian === DEFAULT_JENIS_UJIAN) {
      query = query.or(`jenis_ujian.eq.${activeJenisUjian},jenis_ujian.is.null`);
    } else {
      query = query.eq('jenis_ujian', activeJenisUjian);
    }

    if (subject) query = query.ilike('subject', `%${subject}%`);
    return query;
  });
  if (error) {
    const errMsg =
      typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message || 'Gagal memuat kisi-kisi.')
        : String(error);
    return NextResponse.json({ error: mapKisiSchemaError(errMsg) }, { status: 500 });
  }

  let rows = data || [];
  const rowsForPeriod = rows.filter((row) => {
    if (!row.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return row.jenis_ujian === activeJenisUjian;
  });
  rows = rowsForPeriod;

  if (user.role === 'Guru') {
    rows = filterRowsByGuruScope(rows, user.kelas || '', row => row.subject, row => row.kelas) as KisiKisiRow[];
  }
  // Catatan: Admin dan Kepala Sekolah dapat melihat seluruh Administrasi Soal (kisi-kisi) semua mapel & kelas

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

  // Fallback mapel -> nama guru (untuk data dengan legacy ID seperti guru007, guru002, dll.)
  const subjectTeacherMap = new Map<string, string>();
  try {
    const { data: guruList } = await supabaseAdmin
      .from('users')
      .select('nama, kelas')
      .eq('role', 'Guru');
    for (const g of guruList || []) {
      const tokens = String(g.kelas || '').split(',').map(t => t.trim());
      for (const t of tokens) {
        const sub = t.split(':')[0]?.trim();
        if (sub && !subjectTeacherMap.has(sub.toLowerCase())) {
          subjectTeacherMap.set(sub.toLowerCase(), normalizeText(g.nama));
        }
      }
    }
  } catch {
    // Non-fatal
  }

  const responseRows: KisiKisiResponseRow[] = rows.map((row) => {
    const creatorId = normalizeText(row.created_by);
    const subKey = normalizeText(row.subject).toLowerCase();
    const resolvedName = creatorNameMap.get(creatorId) || subjectTeacherMap.get(subKey) || creatorId || '-';
    return {
      ...row,
      kelas: toJenjangClassLabel(row.kelas),
      created_by_name: resolvedName,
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
      bankId,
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

    let cleanSubject = normalizeText(subject);
    let cleanKelas = toJenjangClassLabel(kelas);
    const cleanTujuan = normalizeText(tujuanPembelajaran);
    const cleanMateri = normalizeText(materiPokok);
    const cleanIndikator = normalizeText(indikatorSoal);
    let cleanSoal = normalizeText(soal);
    let cleanOpsi = normalizeText(opsiJawaban);
    let cleanKunci = normalizeText(kunciJawaban);
    let cleanBentuk = normalizeText(bentukSoal) || '-';
    let cleanNomor = normalizeText(nomorSoal) || '-';
    let parsedBobot = parseBobot(bobot);

    if (user.role === 'Guru') {
      const resolved = await resolveGuruAutoQuestionFields({
        bankId: normalizeText(bankId),
        selectedSubject: cleanSubject,
        selectedKelas: cleanKelas,
        guruScopeRaw: user.kelas || '',
      });
      if (!resolved.ok) {
        return NextResponse.json({ success: false, message: resolved.message });
      }

      cleanSubject = resolved.data.subject;
      cleanKelas = resolved.data.kelas;
      cleanSoal = resolved.data.soal;
      cleanOpsi = resolved.data.opsiJawaban;
      cleanKunci = resolved.data.kunciJawaban;
      cleanBentuk = resolved.data.bentukSoal;
      cleanNomor = resolved.data.nomorSoal;
      parsedBobot = resolved.data.bobot;
    }

    if (!cleanSubject || !cleanKelas || !cleanTujuan || !cleanMateri || !cleanIndikator || !cleanSoal) {
      return NextResponse.json({ success: false, message: 'Subject, kelas, tujuan, materi, indikator, dan soal wajib diisi.' });
    }
    if (cleanBentuk.toLowerCase() === 'esai' || cleanBentuk.toLowerCase() === 'essay') {
      parsedBobot = 0;
    }
    if (parsedBobot === null) {
      return NextResponse.json({ success: false, message: 'Bobot harus angka >= 0.' });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', cleanSubject, cleanKelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Mapel/kelas di luar assignment Anda.' });
    }

    const now = nowIso();
    const activeJenisUjian = await getActiveJenisUjian();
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
      bentuk_soal: cleanBentuk,
      nomor_soal: cleanNomor,
      bobot: parsedBobot,
      catatan: normalizeText(catatan),
      created_by: user.user_id,
      updated_by: user.user_id,
      created_at: now,
      updated_at: now,
      jenis_ujian: activeJenisUjian,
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
      bankId,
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
      .select('kisi_id, subject, kelas, soal, opsi_jawaban, kunci_jawaban, bentuk_soal, nomor_soal, bobot, created_by')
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

    let cleanSubject = normalizeText(subject) || normalizeText(existing.subject);
    let cleanKelas = toJenjangClassLabel(normalizeText(kelas) || normalizeText(existing.kelas));
    const cleanTujuan = normalizeText(tujuanPembelajaran);
    const cleanMateri = normalizeText(materiPokok);
    const cleanIndikator = normalizeText(indikatorSoal);
    let cleanSoal = normalizeText(soal) || normalizeText(existing.soal);
    let cleanOpsi = normalizeText(opsiJawaban) || normalizeText(existing.opsi_jawaban);
    let cleanKunci = normalizeText(kunciJawaban) || normalizeText(existing.kunci_jawaban);
    let cleanBentuk = normalizeText(bentukSoal) || normalizeText(existing.bentuk_soal) || '-';
    let cleanNomor = normalizeText(nomorSoal) || normalizeText(existing.nomor_soal) || '-';

    const existingBobot = parseBobot(existing.bobot);
    let parsedBobot = parseBobot(bobot);
    if (parsedBobot === null) parsedBobot = existingBobot;

    const cleanBankId = normalizeText(bankId);
    if (user.role === 'Guru') {
      if (cleanBankId) {
        const resolved = await resolveGuruAutoQuestionFields({
          bankId: cleanBankId,
          selectedSubject: cleanSubject,
          selectedKelas: cleanKelas,
          guruScopeRaw: user.kelas || '',
        });
        if (!resolved.ok) {
          return NextResponse.json({ success: false, message: resolved.message });
        }

        cleanSubject = resolved.data.subject;
        cleanKelas = resolved.data.kelas;
        cleanSoal = resolved.data.soal;
        cleanOpsi = resolved.data.opsiJawaban;
        cleanKunci = resolved.data.kunciJawaban;
        cleanBentuk = resolved.data.bentukSoal;
        cleanNomor = resolved.data.nomorSoal;
        parsedBobot = resolved.data.bobot;
      } else {
        // Pertahankan data lama jika entri lama belum terkait bank soal.
        cleanSubject = normalizeText(existing.subject);
        cleanKelas = toJenjangClassLabel(existing.kelas);
        cleanSoal = normalizeText(existing.soal);
        cleanOpsi = normalizeText(existing.opsi_jawaban);
        cleanKunci = normalizeText(existing.kunci_jawaban);
        cleanBentuk = normalizeText(existing.bentuk_soal) || '-';
        cleanNomor = normalizeText(existing.nomor_soal) || '-';
        parsedBobot = existingBobot;
      }
    }

    if (!cleanSubject || !cleanKelas || !cleanTujuan || !cleanMateri || !cleanIndikator || !cleanSoal) {
      return NextResponse.json({ success: false, message: 'Subject, kelas, tujuan, materi, indikator, dan soal wajib diisi.' });
    }
    if (cleanBentuk.toLowerCase() === 'esai' || cleanBentuk.toLowerCase() === 'essay') {
      parsedBobot = 0;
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
        bentuk_soal: cleanBentuk,
        nomor_soal: cleanNomor,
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
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      kisiId?: string;
      kisiIds?: unknown;
    };
    const userID = normalizeText(body.userID);
    const token = normalizeText(body.token);

    const user = await verifyTeacherOrAdmin(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }
    if (user.role === 'Kepala Sekolah') {
      return NextResponse.json({ success: false, message: kepalaSekolahReadOnlyMessage() });
    }

    const rawIds = Array.isArray(body.kisiIds)
      ? body.kisiIds
      : body.kisiId
        ? [body.kisiId]
        : [];
    const targetIds = Array.from(
      new Set(rawIds.map((id) => normalizeText(id)).filter(Boolean))
    );
    if (targetIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal 1 data kisi-kisi yang akan dihapus.' });
    }

    const existingRows: Array<{ kisi_id: string; subject: string; kelas: string; created_by: string }> = [];
    for (let i = 0; i < targetIds.length; i += 200) {
      const chunk = targetIds.slice(i, i + 200);
      const { data: rows, error: fetchErr } = await supabaseAdmin
        .from('kisi_kisi')
        .select('kisi_id, subject, kelas, created_by')
        .in('kisi_id', chunk);
      if (fetchErr) {
        return NextResponse.json({ success: false, message: `Gagal membaca data: ${mapKisiSchemaError(fetchErr.message)}` });
      }
      if (rows) {
        existingRows.push(...(rows as Array<{ kisi_id: string; subject: string; kelas: string; created_by: string }>));
      }
    }

    if (existingRows.length === 0) {
      return NextResponse.json({ success: false, message: 'Data kisi-kisi tidak ditemukan.' });
    }

    if (user.role === 'Guru') {
      for (const existing of existingRows) {
        if (!canGuruAccessScope(user.kelas || '', existing.subject, existing.kelas)) {
          return NextResponse.json({ success: false, message: 'Akses ditolak. Terdapat kisi-kisi di luar assignment Anda.' });
        }
        if (normalizeText(existing.created_by) !== user.user_id) {
          return NextResponse.json({ success: false, message: 'Guru hanya dapat menghapus kisi-kisi yang dibuat sendiri.' });
        }
      }
    }

    const deleteIds = existingRows.map((r) => r.kisi_id);
    for (let i = 0; i < deleteIds.length; i += 200) {
      const chunk = deleteIds.slice(i, i + 200);
      const { error } = await supabaseAdmin
        .from('kisi_kisi')
        .delete()
        .in('kisi_id', chunk);
      if (error) {
        return NextResponse.json({ success: false, message: `Gagal menghapus: ${mapKisiSchemaError(error.message)}` });
      }
    }

    return NextResponse.json({ success: true, deletedCount: deleteIds.length });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}
