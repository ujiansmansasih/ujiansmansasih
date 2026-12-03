import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';
import { isSuperAdminAccount } from '@/lib/role-access';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import { getActiveJenisUjian, getJenisUjianShortLabel } from '@/lib/jenis-ujian';
import {
  normalizeSupervisiItems,
  SUPERVISI_COMPONENTS,
} from '@/lib/supervisi-instrumen';
import { formatClassCsvDisplay, formatClassListDisplay } from '@/lib/class-utils';
import fs from 'fs/promises';
import path from 'path';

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
  updated_at: string;
};

type TeacherRow = {
  user_id: string;
  nama: string;
  nip: string;
  kelas: string;
};

type KisiInfoRow = {
  subject: string;
  kelas: string;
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

function normalizeDateOnly(raw: unknown): string | null {
  const value = normalizeText(raw);
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value;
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

async function loadTeacherIdentity(teacherUserId: string) {
  const { data: teacherRow } = await supabaseAdmin
    .from('users')
    .select('user_id, nama, nip, kelas')
    .eq('user_id', teacherUserId)
    .maybeSingle();

  const teacher = (teacherRow || {}) as TeacherRow;
  const assignmentPairs = parseGuruAssignment(normalizeText(teacher.kelas));

  const { data: kisiRows } = await supabaseAdmin
    .from('kisi_kisi')
    .select('subject, kelas')
    .eq('created_by', teacherUserId);
  const inputRows = ((kisiRows || []) as KisiInfoRow[]).map((item) => ({
    subject: normalizeText(item.subject),
    kelas: normalizeText(item.kelas),
  }));

  const mapelList = uniqueSorted([
    ...inputRows.map((item) => item.subject),
    ...assignmentPairs.map((item) => item.subject),
  ]);
  const kelasList = formatClassListDisplay([
    ...inputRows.flatMap((item) => item.kelas.split(/[,|;/]+/)),
    ...assignmentPairs.flatMap((item) => item.kelas.split(/[,|;/]+/)),
  ]);

  return {
    nama: normalizeText(teacher.nama),
    nip: normalizeText(teacher.nip),
    mapel: mapelList.join(', ') || '-',
    kelas: kelasList.join(', ') || '-',
  };
}

function formatDateNoWeekday(raw: string | null): string {
  const value = normalizeDateOnly(raw);
  if (!value) return '-';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function sanitizeFilenamePart(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned || fallback;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = normalizeText(body.userID);
    const token = normalizeText(body.token);
    const teacherUserId = normalizeText(body.teacherUserId);
    const requestedKelas = normalizeText(body.selectedKelas);
    const requestedMapel = normalizeText(body.selectedMapel);

    if (!userID || !token || !teacherUserId) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const sessionUser = await verifyNonSiswa(userID, token);
    const isSuper = sessionUser ? isSuperAdminAccount(sessionUser.role, sessionUser.user_id) : false;
    if (!sessionUser || (!isSuper && sessionUser.role !== 'Guru' && sessionUser.role !== 'Kepala Sekolah')) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }
    if (sessionUser.role === 'Guru' && sessionUser.user_id !== teacherUserId) {
      return NextResponse.json({ success: false, message: 'Guru hanya dapat mengunduh dokumen supervisi milik sendiri.' }, { status: 403 });
    }

    const { data: row, error } = await supabaseAdmin
      .from('supervisi_ujian')
      .select('teacher_user_id, teacher_name, assessor_user_id, assessor_name, items_json, total_score, max_score, supervisi_place, supervisi_date, feedback_text, follow_up_text, updated_at')
      .eq('teacher_user_id', teacherUserId)
      .maybeSingle();
    if (error) {
      return NextResponse.json({ success: false, message: `Gagal membaca data supervisi: ${error.message}` }, { status: 500 });
    }
    if (!row) {
      return NextResponse.json({ success: false, message: 'Data supervisi belum tersedia untuk guru ini.' }, { status: 404 });
    }

    const data = row as SupervisiRow;
    const items = normalizeSupervisiItems(data.items_json);
    const componentScores = SUPERVISI_COMPONENTS.map((component) => {
      const total = component.items.reduce((sum, item) => {
        const current = items[item.key];
        if (!current?.checked) return sum;
        return sum + Number(current.score || 0);
      }, 0);
      return {
        code: component.code,
        title: component.title,
        indicatorCount: component.items.length,
        total,
        max: component.items.length * 4,
      };
    });
    const finalTotal = componentScores.reduce((sum, component) => sum + component.total, 0);
    const finalMax = componentScores.reduce((sum, component) => sum + component.max, 0);
    const teacherIdentity = await loadTeacherIdentity(teacherUserId);
    const savedMeta =
      data.items_json &&
      typeof data.items_json === 'object' &&
      !Array.isArray(data.items_json)
        ? (data.items_json as { _meta?: { kelas?: unknown; mapel?: unknown } })._meta
        : undefined;
    const savedMetaKelas = normalizeText(savedMeta?.kelas);
    const savedMetaMapel = normalizeText(savedMeta?.mapel);
    const teacherName = teacherIdentity.nama || normalizeText(data.teacher_name) || teacherUserId;
    const teacherNip = teacherIdentity.nip || '-';
    const explicitMapel = requestedMapel || savedMetaMapel;
    const teacherMapel = explicitMapel || teacherIdentity.mapel || '-';
    const teacherKelas = formatClassCsvDisplay(requestedKelas || savedMetaKelas || teacherIdentity.kelas, ', ') || '-';
    const assessorName = normalizeText(data.assessor_name) || normalizeText(data.assessor_user_id) || '-';
    const supervisiPlace = normalizeText(data.supervisi_place);
    const supervisiDate = normalizeDateOnly(data.supervisi_date);
    const signaturePlace = supervisiPlace || 'Sumberasih';
    const signatureDate = formatDateNoWeekday(supervisiDate);
    const feedbackText = normalizeText(data.feedback_text);
    const followUpText = normalizeText(data.follow_up_text);

    const {
      AlignmentType,
      BorderStyle,
      Document,
      HeightRule,
      ImageRun,
      LineRuleType,
      Packer,
      Paragraph,
      TabStopType,
      Table,
      TableCell,
      TableRow,
      TextRun,
      WidthType,
    } = await import('docx');

    const PAGE_W = 11906; // A4 width
    const PAGE_H = 16838; // A4 height
    const MARGIN_TOP = 1134; // 2 cm
    const MARGIN_SIDE = 850; // 1.5 cm
    const MARGIN_BOTTOM = 850; // 1.5 cm
    const CONTENT_W = PAGE_W - MARGIN_SIDE * 2;
    const thin = { style: BorderStyle.SINGLE, size: 1, color: '222222' };
    const blue = { style: BorderStyle.SINGLE, size: 10, color: '1F3A68' };
    const borderAll = { top: thin, bottom: thin, left: thin, right: thin };
    const borderBlue = { top: blue, bottom: blue, left: blue, right: blue };
    const borderNone = {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    };
    const signatureSpacerLines = Array.from({ length: 4 }, () => new Paragraph({ children: [new TextRun({ text: '', font: 'Arial', size: 24 })] }));
    const buildIdentityLine = (label: string, value: string) =>
      new Paragraph({
        tabStops: [{ type: TabStopType.LEFT, position: 3200 }],
        children: [
          new TextRun({ text: label, font: 'Arial', size: 24 }),
          new TextRun('\t'),
          new TextRun({ text: `: ${value}`, font: 'Arial', size: 24 }),
        ],
      });

    const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
    const logoPath = path.join(process.cwd(), 'public', 'logosekolah.png');
    let logoBuffer: Buffer | null = null;
    try {
      logoBuffer = await fs.readFile(logoPath);
    } catch {
      logoBuffer = null;
    }

    if (logoBuffer) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              data: logoBuffer,
              transformation: { width: 70, height: 70 },
              type: 'png',
            }),
          ],
        })
      );
    }

    const [cfgMap, activeJenisUjian] = await Promise.all([
      getCachedConfigMap(),
      getActiveJenisUjian(),
    ]);
    const shortKegiatan = getJenisUjianShortLabel(activeJenisUjian);
    const schoolName = String(cfgMap.app_name || 'SMA NEGERI 1 SUMBERASIH').trim().toUpperCase();

    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: `SUPERVISI ADMINISTRASI & KUALITAS SOAL ${shortKegiatan}`, bold: true, size: 24, font: 'Arial' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: schoolName, bold: true, size: 24, font: 'Arial' })],
      }),
      new Paragraph({ children: [new TextRun({ text: '', font: 'Arial', size: 24 })] }),
      new Paragraph({
        children: [new TextRun({ text: 'Data Identitas', bold: true, size: 24, font: 'Arial' })],
      }),
      buildIdentityLine('Nama Lengkap', teacherName),
      buildIdentityLine('NIP', teacherNip),
      buildIdentityLine('Mata Pelajaran', teacherMapel),
      buildIdentityLine('Kelas', teacherKelas),
      buildIdentityLine('Supervisor', assessorName),
      new Paragraph({ children: [new TextRun({ text: '', font: 'Arial', size: 24 })] })
    );

    for (const component of SUPERVISI_COMPONENTS) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `Komponen ${component.code}: ${component.title}`, bold: true, size: 24, font: 'Arial' })],
        })
      );

      children.push(
        new Table({
          width: { size: CONTENT_W, type: WidthType.DXA },
          columnWidths: [500, 2200, CONTENT_W - 500 - 2200 - 900 - 900, 900, 900],
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  borders: borderAll,
                  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'No', bold: true, font: 'Arial', size: 24 })] })],
                }),
                new TableCell({
                  borders: borderAll,
                  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Instrumen Supervisi', bold: true, font: 'Arial', size: 24 })] })],
                }),
                new TableCell({
                  borders: borderAll,
                  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Indikator Supervisi', bold: true, font: 'Arial', size: 24 })] })],
                }),
                new TableCell({
                  borders: borderAll,
                  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Ceklis', bold: true, font: 'Arial', size: 24 })] })],
                }),
                new TableCell({
                  borders: borderAll,
                  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Skor', bold: true, font: 'Arial', size: 24 })] })],
                }),
              ],
            }),
            ...component.items.map((item, idx) => {
              const current = items[item.key];
              return new TableRow({
                children: [
                  new TableCell({
                    borders: borderAll,
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String(idx + 1), font: 'Arial', size: 24 })] })],
                  }),
                  new TableCell({
                    borders: borderAll,
                    children: [new Paragraph({ children: [new TextRun({ text: item.instrument, font: 'Arial', size: 24 })] })],
                  }),
                  new TableCell({
                    borders: borderAll,
                    children: [new Paragraph({ children: [new TextRun({ text: item.indicator, font: 'Arial', size: 24 })] })],
                  }),
                  new TableCell({
                    borders: borderAll,
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: current?.checked ? 'Ya' : 'Tidak', font: 'Arial', size: 24 })] })],
                  }),
                  new TableCell({
                    borders: borderAll,
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: current?.checked ? String(current.score || 0) : '-', font: 'Arial', size: 24 })] })],
                  }),
                ],
              });
            }),
          ],
        })
      );
    }

    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Jumlah Skor', bold: true, size: 24, font: 'Arial' })],
      }),
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [1600, CONTENT_W - 1600 - 1700, 1700],
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Komponen', bold: true, font: 'Arial', size: 24 })] })],
              }),
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Rincian', bold: true, font: 'Arial', size: 24 })] })],
              }),
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Skor', bold: true, font: 'Arial', size: 24 })] })],
              }),
            ],
          }),
          ...componentScores.map((component) => new TableRow({
            children: [
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: component.code, font: 'Arial', size: 24 })] })],
              }),
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ children: [new TextRun({ text: `${component.indicatorCount} indikator`, font: 'Arial', size: 24 })] })],
              }),
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${component.total} / ${component.max}`, font: 'Arial', size: 24 })] })],
              }),
            ],
          })),
          new TableRow({
            children: [
              new TableCell({
                borders: borderAll,
                columnSpan: 2,
                children: [new Paragraph({ children: [new TextRun({ text: 'Total Seluruh Skor Komponen', bold: true, font: 'Arial', size: 24 })] })],
              }),
              new TableCell({
                borders: borderAll,
                children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${finalTotal} / ${finalMax}`, bold: true, font: 'Arial', size: 24 })] })],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({
        children: [new TextRun({ text: 'Refleksi Supervisi', bold: true, size: 24, font: 'Arial' })],
      }),
      new Paragraph({
        children: [new TextRun({ text: 'Umpan Balik dari Kepala Sekolah kepada Guru:', font: 'Arial', size: 24 })],
      }),
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        rows: [
          new TableRow({
            height: { value: 1900, rule: HeightRule.EXACT },
            children: [
              new TableCell({
                borders: borderBlue,
                children: [new Paragraph({ children: [new TextRun({ text: feedbackText, font: 'Arial', size: 24 })] })],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ children: [new TextRun({ text: '', font: 'Arial', size: 24 })] }),
      new Paragraph({
        children: [new TextRun({ text: 'Rencana Tindak Lanjut oleh Guru:', font: 'Arial', size: 24 })],
      }),
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        rows: [
          new TableRow({
            height: { value: 1900, rule: HeightRule.EXACT },
            children: [
              new TableCell({
                borders: borderBlue,
                children: [new Paragraph({ children: [new TextRun({ text: followUpText, font: 'Arial', size: 24 })] })],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ children: [new TextRun({ text: '', font: 'Arial', size: 24 })] }),
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [Math.floor(CONTENT_W / 2), CONTENT_W - Math.floor(CONTENT_W / 2)],
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: borderNone,
                children: [
                  new Paragraph({ children: [new TextRun({ text: 'Mengetahui,', font: 'Arial', size: 24 })] }),
                  new Paragraph({ children: [new TextRun({ text: 'Kepala SMA Negeri 1 Sumberasih', font: 'Arial', size: 24 })] }),
                  ...signatureSpacerLines,
                  new Paragraph({ children: [new TextRun({ text: 'Muhlas Fauzi, S.Pd., M.Pd', font: 'Arial', size: 24 })] }),
                  new Paragraph({ children: [new TextRun({ text: 'NIP. 197702142010011013', font: 'Arial', size: 24 })] }),
                ],
              }),
              new TableCell({
                borders: borderNone,
                children: [
                  new Paragraph({ children: [new TextRun({ text: `${signaturePlace}, ${signatureDate}`, font: 'Arial', size: 24 })] }),
                  new Paragraph({ children: [new TextRun({ text: 'Guru Mata Pelajaran,', font: 'Arial', size: 24 })] }),
                  ...signatureSpacerLines,
                  new Paragraph({ children: [new TextRun({ text: teacherName, font: 'Arial', size: 24 })] }),
                  new Paragraph({ children: [new TextRun({ text: `NIP. ${teacherNip}`, font: 'Arial', size: 24 })] }),
                ],
              }),
            ],
          }),
        ],
      })
    );

    const doc = new Document({
      styles: {
        default: {
          document: {
            paragraph: {
              spacing: { before: 0, after: 0, line: 276, lineRule: LineRuleType.AUTO },
            },
            run: { font: 'Arial', size: 24 },
          },
        },
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: PAGE_W, height: PAGE_H },
              margin: { top: MARGIN_TOP, right: MARGIN_SIDE, bottom: MARGIN_BOTTOM, left: MARGIN_SIDE },
            },
          },
          children,
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const ab = new ArrayBuffer(buffer.length);
    const view = new Uint8Array(ab);
    for (let i = 0; i < buffer.length; i++) view[i] = buffer[i];

    const safeTeacher = sanitizeFilenamePart(teacherName || teacherUserId, teacherUserId);
    const safeMapel = explicitMapel && explicitMapel !== '-'
      ? sanitizeFilenamePart(explicitMapel, '')
      : '';
    const filename = safeMapel
      ? `supervisi_soal_${safeTeacher}_${safeMapel}.docx`
      : `supervisi_soal_${safeTeacher}.docx`;

    return new NextResponse(ab, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(ab.byteLength),
      },
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal membuat dokumen: ' + String(err) }, { status: 500 });
  }
}

