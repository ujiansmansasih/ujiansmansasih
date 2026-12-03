import { NextRequest, NextResponse } from 'next/server';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';
import { isSuperAdminAccount } from '@/lib/role-access';
import {
  computeSupervisiSummary,
  normalizeSupervisiItems,
  SupervisiItemsMap,
} from '@/lib/supervisi-instrumen';
import { formatClassCsvDisplay, formatClassListDisplay } from '@/lib/class-utils';

type SupervisiTeacher = {
  user_id: string;
  nama: string;
  nip: string;
  mapel: string;
  kelas: string;
  kisi_count: number;
  bank_count: number;
};

type SupervisiTeacherRow = {
  user_id: string;
  nama: string;
  nip: string;
  kelas: string;
};

type KisiInfoRow = {
  created_by: string;
  subject: string;
  kelas: string;
};

type SupervisiRow = {
  teacher_user_id: string;
  teacher_name: string;
  assessor_user_id: string;
  assessor_name: string;
  items_json: unknown;
  total_score: number;
  max_score: number;
  supervisi_place: string;
  supervisi_date: string | null;
  feedback_text: string;
  follow_up_text: string;
  created_at: string;
  updated_at: string;
};

async function verifyNonSiswa(userID: string, token: string) {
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

function splitCsv(raw: string): string[] {
  return normalizeText(raw)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseGuruAssignment(raw: string): Array<{ subject: string; kelas: string }> {
  return splitCsv(raw)
    .map((token) => {
      const [subjectPart, ...kelasParts] = token.split(':');
      const subject = normalizeText(subjectPart);
      const kelas = normalizeText(kelasParts.join(':'));
      if (!subject || !kelas) return null;
      return { subject, kelas };
    })
    .filter((item): item is { subject: string; kelas: string } => Boolean(item));
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => normalizeText(value)).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'id', { sensitivity: 'base' })
  );
}

function buildTeacherList(
  teacherRows: SupervisiTeacherRow[],
  kisiRows: KisiInfoRow[],
  bankCountByTeacher: Map<string, number>
): SupervisiTeacher[] {
  return teacherRows.map((row) => {
    const teacherId = normalizeText(row.user_id);
    const assignmentPairs = parseGuruAssignment(row.kelas);
    const fromKisi = kisiRows.filter((item) => normalizeText(item.created_by) === teacherId);

    const mapelList = uniqueSorted([
      ...fromKisi.map((item) => item.subject),
      ...assignmentPairs.map((item) => item.subject),
    ]);
    const kelasList = formatClassListDisplay([
      ...fromKisi.flatMap((item) => item.kelas.split(/[,|;/]+/)),
      ...assignmentPairs.flatMap((item) => item.kelas.split(/[,|;/]+/)),
    ]);

    return {
      user_id: teacherId,
      nama: normalizeText(row.nama),
      nip: normalizeText(row.nip),
      mapel: mapelList.join(', ') || '-',
      kelas: kelasList.join(', ') || '-',
      kisi_count: fromKisi.length,
      bank_count: bankCountByTeacher.get(teacherId) || 0,
    };
  });
}

function normalizeDateOnly(raw: unknown): string | null {
  const value = normalizeText(raw);
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return value;
}

function extractSupervisiMetaField(itemsJson: unknown, field: 'kelas' | 'mapel'): string {
  if (!itemsJson || typeof itemsJson !== 'object' || Array.isArray(itemsJson)) return '';
  const meta = (itemsJson as { _meta?: unknown })._meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return '';
  return normalizeText((meta as Record<string, unknown>)[field]);
}

function mapRecord(row: SupervisiRow) {
  const items = normalizeSupervisiItems(row.items_json);
  const summary = computeSupervisiSummary(items);
  return {
    teacher_user_id: normalizeText(row.teacher_user_id),
    teacher_name: normalizeText(row.teacher_name),
    assessor_user_id: normalizeText(row.assessor_user_id),
    assessor_name: normalizeText(row.assessor_name),
    items,
    total_score: Number(row.total_score || summary.totalScore),
    max_score: Number(row.max_score || summary.maxScore),
    supervisi_kelas: formatClassCsvDisplay(extractSupervisiMetaField(row.items_json, 'kelas'), ', '),
    supervisi_mapel: extractSupervisiMetaField(row.items_json, 'mapel'),
    supervisi_place: normalizeText(row.supervisi_place),
    supervisi_date: normalizeDateOnly(row.supervisi_date),
    feedback_text: normalizeText(row.feedback_text),
    follow_up_text: normalizeText(row.follow_up_text),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function GET(request: NextRequest) {
  const { userID, token } = extractRequestCredentials(request);

  const sessionUser = await verifyNonSiswa(userID, token);
  if (!sessionUser) {
    return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
  }

  const isGuru = sessionUser.role === 'Guru';
  const teacherFilterId = isGuru ? sessionUser.user_id : '';

  let teacherQuery = supabaseAdmin
    .from('users')
    .select('user_id, nama, nip, kelas')
    .eq('role', 'Guru')
    .order('nama', { ascending: true }) as any;
  if (teacherFilterId) {
    teacherQuery = teacherQuery.eq('user_id', teacherFilterId);
  }
  const { data: teacherRows, error: teacherError } = await teacherQuery;
  if (teacherError) {
    return NextResponse.json({ success: false, message: `Gagal memuat daftar guru: ${teacherError.message}` }, { status: 500 });
  }

  const teacherRowsNormalized = ((teacherRows || []) as SupervisiTeacherRow[]).map((row) => ({
    user_id: normalizeText(row.user_id),
    nama: normalizeText(row.nama),
    nip: normalizeText(row.nip),
    kelas: normalizeText(row.kelas),
  }));
  const teacherIds = teacherRowsNormalized.map((row) => row.user_id).filter(Boolean);

  let kisiRows: KisiInfoRow[] = [];
  const bankCountByTeacher = new Map<string, number>();
  if (teacherIds.length > 0) {
    const [kisiRes, bankRes] = await Promise.all([
      supabaseAdmin
        .from('kisi_kisi')
        .select('created_by, subject, kelas')
        .in('created_by', teacherIds),
      supabaseAdmin
        .from('question_bank')
        .select('created_by')
        .in('created_by', teacherIds),
    ]);
    if (kisiRes.error) {
      return NextResponse.json({ success: false, message: `Gagal memuat data administrasi soal: ${kisiRes.error.message}` }, { status: 500 });
    }
    kisiRows = ((kisiRes.data || []) as KisiInfoRow[]).map((row) => ({
      created_by: normalizeText(row.created_by),
      subject: normalizeText(row.subject),
      kelas: normalizeText(row.kelas),
    }));
    for (const row of bankRes.data || []) {
      const creator = normalizeText((row as { created_by?: string }).created_by);
      if (!creator) continue;
      bankCountByTeacher.set(creator, (bankCountByTeacher.get(creator) || 0) + 1);
    }
  }

  let recordQuery = supabaseAdmin
    .from('supervisi_ujian')
    .select('teacher_user_id, teacher_name, assessor_user_id, assessor_name, items_json, total_score, max_score, supervisi_place, supervisi_date, feedback_text, follow_up_text, created_at, updated_at')
    .order('updated_at', { ascending: false }) as any;
  if (teacherFilterId) {
    recordQuery = recordQuery.eq('teacher_user_id', teacherFilterId);
  }
  const { data: rawRecords, error: recordError } = await recordQuery;
  if (recordError) {
    return NextResponse.json({ success: false, message: `Gagal memuat data supervisi: ${recordError.message}` }, { status: 500 });
  }

  const teachers = buildTeacherList(teacherRowsNormalized, kisiRows, bankCountByTeacher);
  const records = ((rawRecords || []) as SupervisiRow[]).map(mapRecord);

  return NextResponse.json({
    success: true,
    teachers,
    records,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = normalizeText(body.userID);
    const token = normalizeText(body.token);
    const teacherUserId = normalizeText(body.teacherUserId);
    const rawItems = body.items;
    const supervisiKelas = normalizeText(body.supervisiKelas);
    const supervisiMapel = normalizeText(body.supervisiMapel);
    const supervisiPlace = normalizeText(body.supervisiPlace);
    const supervisiDate = normalizeDateOnly(body.supervisiDate);
    const feedbackText = normalizeText(body.feedbackText);
    const followUpText = normalizeText(body.followUpText);

    const sessionUser = await verifyNonSiswa(userID, token);
    if (!sessionUser || (sessionUser.role !== 'Kepala Sekolah' && !isSuperAdminAccount(sessionUser.role, sessionUser.user_id))) {
      return NextResponse.json(
        { success: false, message: 'Hanya Kepala Sekolah atau Super Admin yang dapat mengisi instrumen supervisi.' },
        { status: 403 }
      );
    }
    if (!teacherUserId) {
      return NextResponse.json({ success: false, message: 'Pilih guru yang akan dinilai.' }, { status: 400 });
    }

    const { data: teacherRow, error: teacherError } = await supabaseAdmin
      .from('users')
      .select('user_id, nama, role')
      .eq('user_id', teacherUserId)
      .eq('role', 'Guru')
      .maybeSingle();
    if (teacherError) {
      return NextResponse.json({ success: false, message: `Gagal membaca data guru: ${teacherError.message}` }, { status: 500 });
    }
    if (!teacherRow) {
      return NextResponse.json({ success: false, message: 'Data guru tidak ditemukan.' }, { status: 404 });
    }

    const { data: assessorRow } = await supabaseAdmin
      .from('users')
      .select('nama')
      .eq('user_id', sessionUser.user_id)
      .maybeSingle();

    const teacherName = normalizeText((teacherRow as { nama?: string }).nama) || teacherUserId;
    const assessorName = normalizeText((assessorRow as { nama?: string } | null)?.nama) || sessionUser.user_id;
    const items = normalizeSupervisiItems(rawItems);
    const summary = computeSupervisiSummary(items);
    const now = new Date().toISOString();

    const metaToStore: Record<string, string> = {};
    if (supervisiKelas) metaToStore.kelas = supervisiKelas;
    if (supervisiMapel) metaToStore.mapel = supervisiMapel;

    const itemsJsonToStore: Record<string, unknown> = {
      ...(items as Record<string, unknown>),
      ...(Object.keys(metaToStore).length > 0 ? { _meta: metaToStore } : {}),
    };

    const payload = {
      teacher_user_id: teacherUserId,
      teacher_name: teacherName,
      assessor_user_id: sessionUser.user_id,
      assessor_name: assessorName,
      items_json: itemsJsonToStore as SupervisiItemsMap,
      total_score: summary.totalScore,
      max_score: summary.maxScore,
      supervisi_place: supervisiPlace,
      supervisi_date: supervisiDate,
      feedback_text: feedbackText,
      follow_up_text: followUpText,
      updated_at: now,
      created_at: now,
    };

    const { error: upsertError } = await supabaseAdmin
      .from('supervisi_ujian')
      .upsert(payload, { onConflict: 'teacher_user_id' });
    if (upsertError) {
      return NextResponse.json({ success: false, message: `Gagal menyimpan supervisi: ${upsertError.message}` }, { status: 500 });
    }

    const { data: savedRow, error: savedError } = await supabaseAdmin
      .from('supervisi_ujian')
      .select('teacher_user_id, teacher_name, assessor_user_id, assessor_name, items_json, total_score, max_score, supervisi_place, supervisi_date, feedback_text, follow_up_text, created_at, updated_at')
      .eq('teacher_user_id', teacherUserId)
      .maybeSingle();
    if (savedError || !savedRow) {
      return NextResponse.json({ success: false, message: 'Data supervisi tersimpan, tetapi gagal dimuat ulang.' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      record: mapRecord(savedRow as SupervisiRow),
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) }, { status: 500 });
  }
}
