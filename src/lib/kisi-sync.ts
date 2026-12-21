import { supabaseAdmin } from '@/lib/supabase';
import { toJenjangClassLabel } from '@/lib/class-utils';
import { DEFAULT_JENIS_UJIAN, getActiveJenisUjian } from '@/lib/jenis-ujian';
import { fetchAllRows } from '@/lib/supabase-pagination';

const KISI_SYNC_THROTTLE_TTL_MS = 5 * 60 * 1000;
const kisiSyncLastRunAt = new Map<string, number>();
const kisiSyncInFlight = new Map<string, Promise<{ inserted: number; updated: number }>>();

export function invalidateKisiSyncThrottle(): void {
  kisiSyncLastRunAt.clear();
}

export function normalizeQuestionMatchText(value: unknown): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeQuestionTypeLabel(value: unknown): string {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'PG' || raw === 'MC' || raw === 'PILIHAN GANDA') return 'PG';
  if (raw === 'PG_KOMPLEKS' || raw === 'COMPLEX_MC' || raw === 'MCK' || raw === 'PILIHAN GANDA KOMPLEKS') return 'PG_KOMPLEKS';
  if (raw === 'JODOH' || raw === 'MATCHING' || raw === 'MENJODOHKAN') return 'JODOH';
  if (raw === 'BS' || raw === 'TRUE_FALSE' || raw === 'BENAR SALAH' || raw === 'BENAR/SALAH') return 'BS';
  if (raw === 'ESAI' || raw === 'ESSAY' || raw === 'URAIAN') return 'Esai';
  return String(value ?? 'PG').trim() || 'PG';
}

export function formatQuestionTypeDisplay(typeCode: string): string {
  const code = normalizeQuestionTypeLabel(typeCode);
  if (code === 'PG_KOMPLEKS') return 'Pilihan Ganda Kompleks';
  if (code === 'JODOH') return 'Menjodohkan';
  if (code === 'BS') return 'Benar / Salah';
  if (code === 'Esai') return 'Uraian / Esai';
  return 'Pilihan Ganda';
}

export function extractCognitiveLevelFromTags(tagsRaw: unknown, fallback = 'C1'): string {
  const list = Array.isArray(tagsRaw)
    ? tagsRaw.map((t) => String(t ?? '').trim())
    : String(tagsRaw ?? '')
        .split(',')
        .map((t) => t.trim());

  for (const part of list) {
    if (!part) continue;
    const directMatch = part.match(/^c([1-6])$/i);
    if (directMatch) return `C${directMatch[1]}`;
    const prefixedMatch = part.match(/^(?:level|kognitif|cog)\s*[:=-]\s*c?([1-6])$/i);
    if (prefixedMatch) return `C${prefixedMatch[1]}`;
  }
  return fallback;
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
    return String(raw || '').trim();
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const q = String(obj.q ?? obj.statement ?? obj.left ?? '').trim();
    const a = String(obj.a ?? obj.match ?? obj.right ?? '').trim();
    if (q || a) {
      return q && a ? `${q} -> ${a}` : q || a;
    }
    return String(obj.text ?? obj.label ?? obj.value ?? JSON.stringify(raw)).trim();
  }
  return '';
}

export function formatBankOptionsForKisi(optionsRaw: unknown, typeRaw: unknown): string {
  const type = normalizeQuestionTypeLabel(typeRaw).toUpperCase();
  const options = parseOptionsList(optionsRaw);
  if (options.length === 0) return String(optionsRaw || '').trim();

  if (type === 'JODOH') {
    const lines = options
      .map((item, index) => {
        const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const q = String(obj.q ?? obj.statement ?? obj.left ?? '').trim();
        const a = String(obj.a ?? obj.match ?? obj.right ?? '').trim();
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

export function formatBankCorrectAnswerForKisi(correctRaw: unknown, typeRaw: unknown): string {
  const type = normalizeQuestionTypeLabel(typeRaw).toUpperCase();
  const rawText = String(correctRaw || '').trim();

  if (type === 'BS') {
    const parsed = safeJsonParse(correctRaw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>)
        .map(([index, value]) => {
          const idx = Number(index);
          const label = Number.isInteger(idx) ? String(idx + 1) : index;
          const answer = String(value || '').trim();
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

interface BankQuestionRow {
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  image_url?: string;
  options?: unknown;
  correct_answer?: string;
  point?: number;
  tags?: unknown;
  created_by?: string;
  created_at?: string;
  jenis_ujian?: string;
}

interface KisiRow {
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
  created_at?: string;
  updated_at?: string;
  jenis_ujian?: string;
}

export async function syncBankQuestionsToKisiKisi(options?: {
  subject?: string;
  jenisUjian?: string;
  fallbackUserId?: string;
}): Promise<{ inserted: number; updated: number }> {
  try {
    const activeJenisUjian = (options?.jenisUjian || (await getActiveJenisUjian())).trim() || DEFAULT_JENIS_UJIAN;
    const subjectFilter = String(options?.subject || '').trim();
    const fallbackUser = String(options?.fallbackUserId || 'SYSTEM').trim() || 'SYSTEM';

    // Dorong filter jenis_ujian langsung ke SQL + gunakan indeks (jenis_ujian, created_at, id)
    // agar tidak terjadi full-table scan & external disk sort pada question_bank.
    const { data: bankData, error: bankErr } = await fetchAllRows<BankQuestionRow>((from, to) => {
      let bankQuery = supabaseAdmin
        .from('question_bank')
        .select('bank_id, subject, kelas, type, content, options, correct_answer, point, tags, created_by, created_at, jenis_ujian')
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to);

      if (activeJenisUjian === DEFAULT_JENIS_UJIAN) {
        bankQuery = bankQuery.or(`jenis_ujian.eq.${activeJenisUjian},jenis_ujian.is.null`);
      } else {
        bankQuery = bankQuery.eq('jenis_ujian', activeJenisUjian);
      }

      if (subjectFilter) {
        bankQuery = bankQuery.ilike('subject', subjectFilter);
      }
      return bankQuery;
    });

    if (bankErr || !bankData || bankData.length === 0) {
      return { inserted: 0, updated: 0 };
    }

    const activeBankRows = bankData.filter((row) => {
      const rowJenis = String(row.jenis_ujian || '').trim() || DEFAULT_JENIS_UJIAN;
      return rowJenis === activeJenisUjian && String(row.content || '').trim().length > 0;
    });

    if (activeBankRows.length === 0) {
      return { inserted: 0, updated: 0 };
    }

    type UniqueBankItem = {
      row: BankQuestionRow;
      subjectClean: string;
      subjectKey: string;
      jenjangKelas: string;
      contentNorm: string;
      seqNo: number;
    };

    const uniqueByGroupAndContent = new Map<string, UniqueBankItem>();
    const groupCounters = new Map<string, number>();

    for (const row of activeBankRows) {
      const subjectClean = String(row.subject || '').trim();
      const jenjangKelas = toJenjangClassLabel(row.kelas) || String(row.kelas || '').trim().toUpperCase();
      const contentNorm = normalizeQuestionMatchText(row.content);
      if (!subjectClean || !jenjangKelas || !contentNorm) continue;

      const subjectKey = subjectClean.toLowerCase();
      const groupKey = `${subjectKey}__${jenjangKelas.toLowerCase()}`;
      const dedupKey = `${groupKey}__${contentNorm}`;

      if (!uniqueByGroupAndContent.has(dedupKey)) {
        const nextSeq = (groupCounters.get(groupKey) || 0) + 1;
        groupCounters.set(groupKey, nextSeq);
        uniqueByGroupAndContent.set(dedupKey, {
          row,
          subjectClean,
          subjectKey,
          jenjangKelas,
          contentNorm,
          seqNo: nextSeq,
        });
      }
    }

    if (uniqueByGroupAndContent.size === 0) {
      return { inserted: 0, updated: 0 };
    }

    const { data: kisiData, error: kisiErr } = await fetchAllRows<KisiRow>((from, to) => {
      let kisiQuery = supabaseAdmin
        .from('kisi_kisi')
        .select('id, kisi_id, subject, kelas, jenis_ujian, tujuan_pembelajaran, materi_pokok, indikator_soal, soal, opsi_jawaban, kunci_jawaban, level_kognitif, bentuk_soal, nomor_soal, bobot, catatan, created_by, updated_by, created_at, updated_at')
        .order('updated_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to);

      if (subjectFilter) {
        kisiQuery = kisiQuery.ilike('subject', subjectFilter);
      }
      return kisiQuery;
    });
    if (kisiErr) {
      return { inserted: 0, updated: 0 };
    }

    const allKisiRows = kisiData || [];
    const activeKisiByKey = new Map<string, KisiRow>();
    const archiveKisiByKey = new Map<string, KisiRow>();

    for (const kRow of allKisiRows) {
      const subjectKey = String(kRow.subject || '').trim().toLowerCase();
      const jenjang = (toJenjangClassLabel(kRow.kelas) || String(kRow.kelas || '').trim()).toLowerCase();
      const soalNorm = normalizeQuestionMatchText(kRow.soal);
      if (!subjectKey || !jenjang || !soalNorm) continue;

      const matchKey = `${subjectKey}__${jenjang}__${soalNorm}`;
      const rowJenis = String(kRow.jenis_ujian || '').trim() || DEFAULT_JENIS_UJIAN;

      if (rowJenis === activeJenisUjian) {
        if (!activeKisiByKey.has(matchKey)) {
          activeKisiByKey.set(matchKey, kRow);
        }
      } else {
        if (!archiveKisiByKey.has(matchKey)) {
          archiveKisiByKey.set(matchKey, kRow);
        }
      }
    }

    const nowIso = new Date().toISOString();
    const rowsToInsert: Record<string, unknown>[] = [];
    const rowsToUpdate: { kisi_id: string; payload: Record<string, unknown> }[] = [];

    let idx = 0;
    for (const [dedupKey, item] of uniqueByGroupAndContent.entries()) {
      idx += 1;
      const { row, subjectClean, jenjangKelas, seqNo } = item;
      const bentukSoal = normalizeQuestionTypeLabel(row.type);
      const opsiJawaban = formatBankOptionsForKisi(row.options, bentukSoal);
      const kunciJawaban = formatBankCorrectAnswerForKisi(row.correct_answer, bentukSoal);
      const bobot = bentukSoal === 'Esai' ? 0 : Math.max(0, Number(row.point ?? 1) || 1);
      const soalText = String(row.content || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .trim();
      const tagLevel = extractCognitiveLevelFromTags(row.tags, 'C1');

      const existingActive = activeKisiByKey.get(dedupKey);
      if (!existingActive) {
        const archivedMatch = archiveKisiByKey.get(dedupKey);
        const defaultTujuan = `Memahami dan menguasai kompetensi mata pelajaran ${subjectClean}`;
        const defaultMateri = subjectClean;
        const defaultIndikator = `Disajikan soal ${formatQuestionTypeDisplay(bentukSoal).toLowerCase()}, peserta didik dapat menentukan jawaban yang tepat.`;

        const tujuanPembelajaran = String(archivedMatch?.tujuan_pembelajaran || '').trim() || defaultTujuan;
        const materiPokok = String(archivedMatch?.materi_pokok || '').trim() || defaultMateri;
        const indikatorSoal = String(archivedMatch?.indikator_soal || '').trim() || defaultIndikator;
        const levelKognitif =
          extractCognitiveLevelFromTags(row.tags, '') ||
          String(archivedMatch?.level_kognitif || '').trim().toUpperCase() ||
          tagLevel;
        const catatan = String(archivedMatch?.catatan || '').trim();
        const actor = String(row.created_by || '').trim() || fallbackUser;

        rowsToInsert.push({
          kisi_id: `KISI-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          subject: subjectClean,
          kelas: jenjangKelas,
          tujuan_pembelajaran: tujuanPembelajaran,
          materi_pokok: materiPokok,
          indikator_soal: indikatorSoal,
          soal: soalText,
          opsi_jawaban: opsiJawaban,
          kunci_jawaban: kunciJawaban,
          level_kognitif: levelKognitif,
          bentuk_soal: bentukSoal,
          nomor_soal: String(seqNo),
          bobot,
          catatan,
          created_by: actor,
          updated_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
          jenis_ujian: activeJenisUjian,
        });
      } else {
        const patch: Record<string, unknown> = {};
        if (String(existingActive.opsi_jawaban || '').trim() !== opsiJawaban) {
          patch.opsi_jawaban = opsiJawaban;
        }
        if (String(existingActive.kunci_jawaban || '').trim() !== kunciJawaban) {
          patch.kunci_jawaban = kunciJawaban;
        }
        if (normalizeQuestionTypeLabel(existingActive.bentuk_soal) !== bentukSoal) {
          patch.bentuk_soal = bentukSoal;
        }
        if (Number(existingActive.bobot || 0) !== bobot) {
          patch.bobot = bobot;
        }
        if (!String(existingActive.nomor_soal || '').trim() || existingActive.nomor_soal === '-') {
          patch.nomor_soal = String(seqNo);
        }
        if (Object.keys(patch).length > 0) {
          patch.updated_at = nowIso;
          rowsToUpdate.push({ kisi_id: existingActive.kisi_id, payload: patch });
        }
      }
    }

    let inserted = 0;
    if (rowsToInsert.length > 0) {
      const chunkSize = 100;
      for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
        const chunk = rowsToInsert.slice(i, i + chunkSize);
        const { error: insertErr } = await supabaseAdmin.from('kisi_kisi').insert(chunk);
        if (!insertErr) {
          inserted += chunk.length;
        } else {
          console.error('[syncBankQuestionsToKisiKisi] insert error:', insertErr.message);
        }
      }
    }

    let updated = 0;
    for (const item of rowsToUpdate) {
      const { error: updateErr } = await supabaseAdmin
        .from('kisi_kisi')
        .update(item.payload)
        .eq('kisi_id', item.kisi_id);
      if (!updateErr) updated += 1;
    }

    const cacheKey = `${activeJenisUjian.toLowerCase()}::${subjectFilter.toLowerCase()}`;
    kisiSyncLastRunAt.set(cacheKey, Date.now());
    return { inserted, updated };
  } catch (err) {
    console.error('[syncBankQuestionsToKisiKisi] unexpected error:', err);
    return { inserted: 0, updated: 0 };
  }
}

/**
 * Versi throttled (TTL 5 menit + request coalescing) untuk dipanggil pada endpoint GET /api/kisi-kisi
 * agar setiap kunjungan halaman Administrasi Soal tidak memicu scan & sort ulang 2 tabel besar.
 */
export async function syncBankQuestionsToKisiKisiThrottled(options?: {
  subject?: string;
  jenisUjian?: string;
  fallbackUserId?: string;
}): Promise<{ inserted: number; updated: number }> {
  const activeJenisUjian = (options?.jenisUjian || (await getActiveJenisUjian())).trim() || DEFAULT_JENIS_UJIAN;
  const subjectFilter = String(options?.subject || '').trim();
  const specificKey = `${activeJenisUjian.toLowerCase()}::${subjectFilter.toLowerCase()}`;
  const globalKey = `${activeJenisUjian.toLowerCase()}::`;
  const now = Date.now();

  const lastSpecific = kisiSyncLastRunAt.get(specificKey) || 0;
  const lastGlobal = kisiSyncLastRunAt.get(globalKey) || 0;
  if (now - lastSpecific < KISI_SYNC_THROTTLE_TTL_MS || now - lastGlobal < KISI_SYNC_THROTTLE_TTL_MS) {
    return { inserted: 0, updated: 0 };
  }

  const pending = kisiSyncInFlight.get(specificKey) || kisiSyncInFlight.get(globalKey);
  if (pending) {
    return pending;
  }

  const job = syncBankQuestionsToKisiKisi({
    ...options,
    jenisUjian: activeJenisUjian,
  }).finally(() => {
    kisiSyncInFlight.delete(specificKey);
  });

  kisiSyncInFlight.set(specificKey, job);
  return job;
}
