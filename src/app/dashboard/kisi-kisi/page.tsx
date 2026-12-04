'use client';

import { useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
import { parseGuruScopes } from '@/lib/guru-scope';
import { buildJenjangClassOptions, matchesClassFilter, toJenjangClassLabel } from '@/lib/class-utils';
import { isAdminOrSuperRole } from '@/lib/role-access';

type KisiKisiItem = {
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
  created_by_name?: string;
  updated_at: string;
};

type BankQuestion = {
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  options: unknown;
  correct_answer: string;
  point: number;
  created_at: string;
};

type NumberedBankQuestion = BankQuestion & {
  nomor: number;
};

type FormState = {
  subject: string;
  kelas: string;
  bankId: string;
  tujuanPembelajaran: string;
  materiPokok: string;
  indikatorSoal: string;
  soal: string;
  opsiJawaban: string;
  kunciJawaban: string;
  levelKognitif: string;
  bentukSoal: string;
  nomorSoal: string;
  bobot: string;
  catatan: string;
};

const EMPTY_FORM: FormState = {
  subject: '',
  kelas: '',
  bankId: '',
  tujuanPembelajaran: '',
  materiPokok: '',
  indikatorSoal: '',
  soal: '',
  opsiJawaban: '',
  kunciJawaban: '',
  levelKognitif: 'C1',
  bentukSoal: 'PG',
  nomorSoal: '',
  bobot: '0',
  catatan: '',
};

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr.map(v => v.trim()).filter(Boolean)));
  if (Array.isArray(raw)) return uniq(raw.map(v => String(v || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map(v => String(v || '')));
    } catch {
      // fallback split
    }
    return uniq(text.split(','));
  }
  return [];
}

function normalizeText(raw: unknown): string {
  return String(raw || '').trim();
}

function normalizeForMatch(raw: unknown): string {
  return String(raw || '').replace(/\s+/g, ' ').trim().toLowerCase();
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

function optionLabel(index: number): string {
  if (index >= 0 && index < 26) return String.fromCharCode(65 + index);
  return String(index + 1);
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
        const text = normalizeText(item);
        if (!text) return '';
        return `${index + 1}. ${text}`;
      })
      .filter(Boolean);
    return lines.join('\n');
  }

  const lines = options
    .map((item, index) => {
      const text = normalizeText(item);
      if (!text) return '';
      return `${optionLabel(index)}. ${text}`;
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
      const lines = Object.entries(parsed as Record<string, unknown>)
        .map(([key, value]) => {
          const idx = Number(key);
          const label = Number.isInteger(idx) ? String(idx + 1) : key;
          const answer = normalizeText(value);
          if (!answer) return '';
          return `${label}. ${answer}`;
        })
        .filter(Boolean);
      if (lines.length > 0) return lines.join('\n');
    }
  }

  if (type === 'JODOH' && !rawText) return 'Auto-Check';
  return rawText || '-';
}

function stripHtml(raw: string): string {
  return String(raw || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function shortenText(raw: string, max = 90): string {
  const text = stripHtml(raw);
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}...`;
}

export default function KisiKisiPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [items, setItems] = useState<KisiKisiItem[]>([]);
  const [bankQuestions, setBankQuestions] = useState<BankQuestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingBankQuestions, setLoadingBankQuestions] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [normalizingJenjang, setNormalizingJenjang] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [filterSubject, setFilterSubject] = useState('');
  const [filterKelas, setFilterKelas] = useState('');
  const [selectedKisiIds, setSelectedKisiIds] = useState<Set<string>>(new Set());
  const [deletingBulk, setDeletingBulk] = useState(false);
  const isGuru = session?.role === 'Guru';

  const numberedBankQuestions = useMemo<NumberedBankQuestion[]>(() => {
    return [...bankQuestions]
      .filter((row) => matchesClassFilter(row.kelas, form.kelas || row.kelas))
      .sort((a, b) => {
        const aTime = new Date(String(a.created_at || '')).getTime();
        const bTime = new Date(String(b.created_at || '')).getTime();
        const safeATime = Number.isFinite(aTime) ? aTime : 0;
        const safeBTime = Number.isFinite(bTime) ? bTime : 0;
        if (safeATime !== safeBTime) return safeATime - safeBTime;
        return normalizeText(a.bank_id).localeCompare(normalizeText(b.bank_id), 'id', { sensitivity: 'base' });
      })
      .map((row, idx) => ({ ...row, nomor: idx + 1 }));
  }, [bankQuestions, form.kelas]);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    let active = true;
    async function loadConfigAndData() {
      let nextMapel: string[] = [];
      let nextKelas: string[] = [];
      try {
        const cfgRes = await fetch('/api/config');
        const cfg = await cfgRes.json();
        nextMapel = normalizeStringList(cfg.listMapel);
        nextKelas = normalizeStringList(cfg.listKelas);

        if (s.role === 'Guru') {
          const scopes = parseGuruScopes(s.kelas || '');
          if (scopes.length === 0) {
            nextMapel = [];
            nextKelas = [];
          } else {
            const scopedSubjects = Array.from(new Set(scopes.map((scope) => scope.subject)));
            nextMapel = scopedSubjects;

            const scopedClasses = Array.from(new Set(scopes.flatMap((scope) => scope.kelas)));
            if (scopedClasses.length > 0) {
              const scopeJenjang = buildJenjangClassOptions(scopedClasses);
              const configJenjang = buildJenjangClassOptions(nextKelas);
              const allowKelas = new Set(scopeJenjang.map((value) => value.toLowerCase()));
              nextKelas = configJenjang.filter((value) => allowKelas.has(value.toLowerCase()));
              if (nextKelas.length === 0) nextKelas = scopeJenjang;
            } else {
              nextKelas = [];
            }
          }
        }

        // Kisi-kisi diterapkan per jenjang kelas (X/XI/XII), bukan per rombel.
        nextKelas = buildJenjangClassOptions(nextKelas);
      } catch {
        nextMapel = [];
        nextKelas = [];
      }

      if (!active) return;
      setListMapel(nextMapel);
      setListKelas(nextKelas);
      setForm((prev) => ({
        ...prev,
        subject: (prev.subject && nextMapel.includes(prev.subject)) ? prev.subject : (nextMapel[0] || ''),
        kelas: (prev.kelas && nextKelas.includes(prev.kelas)) ? prev.kelas : (nextKelas[0] || ''),
      }));
      const isGuruRole = String(s.role || '').toLowerCase() === 'guru';
      const defaultSubjectFilter = (isGuruRole || nextMapel.length === 1) && nextMapel.length > 0
        ? nextMapel[0]
        : '';
      const defaultKelasFilter = (isGuruRole || nextKelas.length === 1) && nextKelas.length > 0
        ? nextKelas[0]
        : '';
      setFilterSubject(defaultSubjectFilter);
      setFilterKelas(defaultKelasFilter);
    }

    void loadConfigAndData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    void loadItems(session, filterSubject, filterKelas);
  }, [session, filterSubject, filterKelas]);

  useEffect(() => {
    if (!session || session.role !== 'Guru') {
      setBankQuestions([]);
      return;
    }
    const activeSession = session;

    const subject = normalizeText(form.subject);
    const kelas = normalizeText(form.kelas);
    if (!subject || !kelas) {
      setBankQuestions([]);
      return;
    }

    let active = true;
    async function loadBankQuestions() {
      setLoadingBankQuestions(true);
      try {
        const params = new URLSearchParams({
          userID: activeSession.userID,
          token: activeSession.token,
          subject,
          kelas,
        });
        const res = await fetch(`/api/question-bank?${params.toString()}`);
        const data = await res.json();
        if (!active) return;
        const rows = (Array.isArray(data) ? data : [])
          .map((item) => {
            const row = item as Record<string, unknown>;
            return {
              bank_id: normalizeText(row.bank_id),
              subject: normalizeText(row.subject),
              kelas: normalizeText(row.kelas),
              type: normalizeText(row.type),
              content: normalizeText(row.content),
              options: row.options,
              correct_answer: normalizeText(row.correct_answer),
              point: Number(row.point) || 0,
              created_at: normalizeText(row.created_at),
            } as BankQuestion;
          })
          .filter((row) => row.bank_id);
        setBankQuestions(rows);
      } catch {
        if (!active) return;
        setBankQuestions([]);
      } finally {
        if (active) setLoadingBankQuestions(false);
      }
    }

    void loadBankQuestions();
    return () => {
      active = false;
    };
  }, [session, form.subject, form.kelas]);

  function applyBankQuestionToForm(bankId: string) {
    const selected = numberedBankQuestions.find((row) => row.bank_id === bankId);
    if (!selected) {
      setForm((prev) => ({
        ...prev,
        bankId: '',
        ...(editingId
          ? {}
          : {
            soal: '',
            opsiJawaban: '',
            kunciJawaban: '',
            bentukSoal: 'PG',
            nomorSoal: '',
            bobot: '0',
          }),
      }));
      return;
    }

    setForm((prev) => ({
      ...prev,
      bankId: selected.bank_id,
      subject: selected.subject || prev.subject,
      soal: selected.content || '',
      opsiJawaban: formatBankOptions(selected.options, selected.type),
      kunciJawaban: formatBankCorrectAnswer(selected.correct_answer, selected.type),
      bentukSoal: selected.type || '-',
      nomorSoal: String(selected.nomor),
      bobot: String(selected.point ?? 0),
    }));
  }

  useEffect(() => {
    if (!isGuru || !editingId || form.bankId || numberedBankQuestions.length === 0) return;
    const matched = numberedBankQuestions.find((row) =>
      normalizeForMatch(row.content) === normalizeForMatch(form.soal) &&
      normalizeForMatch(row.type) === normalizeForMatch(form.bentukSoal) &&
      Number(row.point || 0) === Number(form.bobot || 0)
    );
    if (!matched) return;
    applyBankQuestionToForm(matched.bank_id);
  }, [isGuru, editingId, form.bankId, form.soal, form.bentukSoal, form.bobot, numberedBankQuestions]);

  async function loadItems(s: SessionUser, subject: string, kelas: string) {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        userID: s.userID,
        token: s.token,
        subject,
        kelas,
      });
      const res = await fetch(`/api/kisi-kisi?${params}`);
      const data = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  function resetForm() {
    setEditingId('');
    setForm({
      ...EMPTY_FORM,
      subject: listMapel[0] || '',
      kelas: listKelas[0] || '',
    });
  }

  function startEdit(item: KisiKisiItem) {
    setEditingId(item.kisi_id);
    setShowForm(true);
    setForm({
      subject: item.subject || '',
      kelas: toJenjangClassLabel(item.kelas || ''),
      bankId: '',
      tujuanPembelajaran: item.tujuan_pembelajaran || '',
      materiPokok: item.materi_pokok || '',
      indikatorSoal: item.indikator_soal || '',
      soal: item.soal || '',
      opsiJawaban: item.opsi_jawaban || '',
      kunciJawaban: item.kunci_jawaban || '',
      levelKognitif: item.level_kognitif || 'C1',
      bentukSoal: item.bentuk_soal || 'PG',
      nomorSoal: item.nomor_soal || '',
      bobot: String(item.bobot ?? 0),
      catatan: item.catatan || '',
    });
  }

  async function saveKisiKisi() {
    if (!session) return;
    if (!form.subject || !form.kelas || !form.tujuanPembelajaran || !form.materiPokok || !form.indikatorSoal) {
      alert('Subject, kelas, tujuan, materi, dan indikator wajib diisi.');
      return;
    }
    if (isGuru && !editingId && !form.bankId) {
      alert('Guru wajib memilih nomor soal dari Bank Soal.');
      return;
    }
    if (!isGuru && !form.soal) {
      alert('Soal wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        userID: session.userID,
        token: session.token,
        kisiId: editingId,
        ...form,
      };
      const res = await fetch('/api/kisi-kisi', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal menyimpan kisi-kisi.');
        return;
      }
      resetForm();
      setShowForm(false);
      await loadItems(session, filterSubject, filterKelas);
    } catch {
      alert('Terjadi kesalahan saat menyimpan kisi-kisi.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteKisiKisi(kisiId: string) {
    if (!session) return;
    if (!confirm('Hapus data kisi-kisi ini?')) return;
    const res = await fetch('/api/kisi-kisi', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userID: session.userID,
        token: session.token,
        kisiId,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      alert(data.message || 'Gagal menghapus kisi-kisi.');
      return;
    }
    setSelectedKisiIds((prev) => {
      const next = new Set(prev);
      next.delete(kisiId);
      return next;
    });
    await loadItems(session, filterSubject, filterKelas);
  }

  const selectableKisiIds = useMemo(() => {
    if (!session || session.role === 'Kepala Sekolah') return [];
    return items
      .filter((item) => !isGuru || normalizeText(item.created_by) === normalizeText(session.userID))
      .map((item) => item.kisi_id);
  }, [items, session, isGuru]);

  const selectedVisibleKisiIds = useMemo(
    () => selectableKisiIds.filter((id) => selectedKisiIds.has(id)),
    [selectableKisiIds, selectedKisiIds]
  );

  const isAllKisiSelected =
    selectableKisiIds.length > 0 &&
    selectedVisibleKisiIds.length === selectableKisiIds.length;

  function toggleSelectAllKisi() {
    setSelectedKisiIds((prev) => {
      const next = new Set(prev);
      if (isAllKisiSelected) {
        for (const id of selectableKisiIds) next.delete(id);
      } else {
        for (const id of selectableKisiIds) next.add(id);
      }
      return next;
    });
  }

  function toggleSelectKisi(kisiId: string) {
    setSelectedKisiIds((prev) => {
      const next = new Set(prev);
      if (next.has(kisiId)) next.delete(kisiId);
      else next.add(kisiId);
      return next;
    });
  }

  async function deleteSelectedKisiKisi() {
    if (!session || session.role === 'Kepala Sekolah' || selectedVisibleKisiIds.length === 0 || deletingBulk) return;
    if (!confirm(`Hapus ${selectedVisibleKisiIds.length} data kisi-kisi terpilih?`)) return;

    setDeletingBulk(true);
    try {
      const res = await fetch('/api/kisi-kisi', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          kisiIds: selectedVisibleKisiIds,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal menghapus kisi-kisi terpilih.');
        return;
      }
      setSelectedKisiIds(new Set());
      await loadItems(session, filterSubject, filterKelas);
    } catch {
      alert('Terjadi kesalahan saat menghapus kisi-kisi terpilih.');
    } finally {
      setDeletingBulk(false);
    }
  }

  async function downloadKisiKisiDoc() {
    if (!session) return;
    if (!filterSubject || !filterKelas) {
      alert('Pilih filter Mata Pelajaran dan Kelas terlebih dahulu.');
      return;
    }

    setDownloading(true);
    try {
      const res = await fetch('/api/kisi-kisi/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          subject: filterSubject,
          kelas: filterKelas,
        }),
      });

      if (!res.ok) {
        let message = 'Gagal mendownload dokumen.';
        try {
          const data = await res.json();
          message = data.message || data.error || message;
        } catch {
          // ignore json parse fail
        }
        alert(message);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const contentDisposition = res.headers.get('content-disposition') || '';
      const match = contentDisposition.match(/filename="([^"]+)"/i);
      const filename = match?.[1] || `kisi-kisi_${filterSubject}_${filterKelas}.docx`;

      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('Terjadi kesalahan saat mendownload dokumen.');
    } finally {
      setDownloading(false);
    }
  }

  function escapeHtmlForPrint(raw: unknown): string {
    return String(raw ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function printKisiKisiA4() {
    if (items.length === 0) {
      alert('Tidak ada data kisi-kisi untuk dicetak.');
      return;
    }

    const printWindow = window.open('', '_blank', 'width=1200,height=800');
    if (!printWindow) {
      alert('Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan sebagai PDF.');
      return;
    }

    const subjectLabel = filterSubject || items[0]?.subject || 'Semua Mapel';
    const kelasLabel = filterKelas || items[0]?.kelas || 'Semua Kelas';
    const guruLabel = items[0]?.created_by_name || session?.username || '-';
    const tanggalLabel = new Date().toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    const rowsHtml = items
      .map((item, idx) => `
        <tr>
          <td class="text-center">${idx + 1}</td>
          <td>${escapeHtmlForPrint(item.tujuan_pembelajaran || '-')}</td>
          <td>${escapeHtmlForPrint(item.materi_pokok || '-')}</td>
          <td>${escapeHtmlForPrint(item.indikator_soal || '-')}</td>
          <td class="pre-wrap">${escapeHtmlForPrint(item.soal || '-')}</td>
          <td class="pre-wrap">${escapeHtmlForPrint(item.opsi_jawaban || '-')}</td>
          <td class="pre-wrap font-bold">${escapeHtmlForPrint(item.kunci_jawaban || '-')}</td>
        </tr>
      `)
      .join('');

    printWindow.document.write(`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Kisi-Kisi Soal - ${escapeHtmlForPrint(subjectLabel)} (${escapeHtmlForPrint(kelasLabel)})</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; font-family: Arial, sans-serif; font-size: 10pt; color: #1e293b; background: #fff; }
    .kop { text-align: center; margin-bottom: 12px; }
    .kop h1 { font-size: 14pt; font-weight: 800; letter-spacing: 0.4px; }
    .kop h2 { font-size: 11pt; font-weight: 700; margin-top: 2px; }
    .meta { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10pt; }
    .meta td { padding: 2px 4px; border: none; vertical-align: top; }
    .meta td.label { width: 140px; font-weight: 600; }
    .meta td.colon { width: 14px; }
    .data-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 9.5pt; }
    .data-table th, .data-table td {
      border: 1px solid #334155;
      padding: 6px;
      vertical-align: top;
      text-align: left;
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    .data-table th { background: #f1f5f9; font-weight: 700; }
    .data-table thead { display: table-header-group; }
    .data-table tr { page-break-inside: avoid; break-inside: avoid; }
    .text-center { text-align: center !important; }
    .pre-wrap { white-space: pre-wrap; }
    .font-bold { font-weight: 700; }
    .sig-table { width: 100%; border-collapse: collapse; margin-top: 24px; font-size: 10pt; page-break-inside: avoid; break-inside: avoid; }
    .sig-table td { width: 50%; border: none; vertical-align: top; padding: 0 12px; }
    .sig-space { height: 56px; }
  </style>
</head>
<body>
  <div class="kop">
    <h1>KISI-KISI SOAL</h1>
    <h2>SMA NEGERI 1 SUMBERASIH</h2>
  </div>
  <table class="meta">
    <tr><td class="label">Nama Lengkap</td><td class="colon">:</td><td>${escapeHtmlForPrint(guruLabel)}</td></tr>
    <tr><td class="label">Mata Pelajaran</td><td class="colon">:</td><td>${escapeHtmlForPrint(subjectLabel)}</td></tr>
    <tr><td class="label">Kelas</td><td class="colon">:</td><td>${escapeHtmlForPrint(kelasLabel)}</td></tr>
  </table>
  <table class="data-table">
    <colgroup>
      <col style="width: 4%;" />
      <col style="width: 16%;" />
      <col style="width: 13%;" />
      <col style="width: 15%;" />
      <col style="width: 24%;" />
      <col style="width: 20%;" />
      <col style="width: 8%;" />
    </colgroup>
    <thead>
      <tr>
        <th class="text-center">No</th>
        <th>Tujuan</th>
        <th>Materi</th>
        <th>Indikator</th>
        <th>Soal</th>
        <th>Opsi Jawaban</th>
        <th>Kunci</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
  <table class="sig-table">
    <tr>
      <td>
        <p>Mengetahui,</p>
        <p>Kepala SMA Negeri 1 Sumberasih</p>
        <div class="sig-space"></div>
        <p><strong>_________________________</strong></p>
      </td>
      <td>
        <p>Sumberasih, ${escapeHtmlForPrint(tanggalLabel)}</p>
        <p>Guru Mata Pelajaran,</p>
        <div class="sig-space"></div>
        <p><strong>${escapeHtmlForPrint(guruLabel)}</strong></p>
      </td>
    </tr>
  </table>
  <script>
    window.onload = function() {
      window.addEventListener('afterprint', function() { window.close(); });
      setTimeout(function() { window.print(); }, 250);
    };
  </script>
</body>
</html>`);
    printWindow.document.close();
  }

  async function normalizeKelasJenjangNow() {
    if (!session || !isAdminOrSuperRole(session.role)) return;
    if (!confirm('Normalisasi kelas kisi-kisi ke jenjang (X/XI/XII) sekarang?')) return;

    setNormalizingJenjang(true);
    try {
      const res = await fetch('/api/kisi-kisi/normalize-jenjang', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || 'Gagal normalisasi kelas jenjang.');
        return;
      }

      const normalized = Number(data.normalized || 0);
      const failed = Number(data.failed || 0);
      const totalRows = Number(data.totalRows || 0);
      alert(
        failed > 0
          ? `Normalisasi selesai sebagian.\nTotal: ${totalRows}\nBerhasil: ${normalized}\nGagal: ${failed}`
          : `Normalisasi berhasil.\nTotal: ${totalRows}\nDiperbarui: ${normalized}`
      );
      await loadItems(session, filterSubject, filterKelas);
    } catch {
      alert('Terjadi kesalahan saat normalisasi kelas jenjang.');
    } finally {
      setNormalizingJenjang(false);
    }
  }

  if (!session) {
    return (
      <div className="min-h-[30vh] flex items-center justify-center">
        <i className="fas fa-circle-notch fa-spin text-blue-500 text-2xl" />
      </div>
    );
  }

  if (session.role === 'Siswa') {
    return (
      <div className="dash-card p-6 text-center text-slate-500">
        Menu ini hanya untuk Admin, Kepala Sekolah, dan Guru.
      </div>
    );
  }

  const isKepalaSekolah = session.role === 'Kepala Sekolah';

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2.5 fade-in pb-1">
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading leading-tight">Administrasi Soal</h1>
          <p className="text-slate-500 text-xs mt-0.5">
            {isKepalaSekolah
              ? 'Tinjauan Kisi-Kisi & Administrasi Soal hasil input Guru untuk supervisi Kepala Sekolah.'
              : isGuru
                ? 'Tarik soal otomatis ke Kisi-Kisi dari Bank Soal sesuai mapel dan kelas assignment.'
                : 'Kelola Administrasi & Kisi-Kisi Soal berdasarkan mapel dan kelas.'}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {!isKepalaSekolah && (
            <button
              onClick={() => {
                if (showForm && !editingId) {
                  setShowForm(false);
                } else {
                  resetForm();
                  setShowForm(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold transition-all ${
                showForm && !editingId
                  ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  : 'btn-primary'
              }`}
            >
              <i className={`fas ${showForm && !editingId ? 'fa-chevron-up' : 'fa-plus'}`} />
              {showForm && !editingId ? 'Tutup Form' : 'Tambah Kisi-Kisi'}
            </button>
          )}
          {isAdminOrSuperRole(session.role) && (
            <button
              onClick={normalizeKelasJenjangNow}
              disabled={normalizingJenjang}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 h-8 px-2.5 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
              title="Normalisasi kelas kisi-kisi menjadi jenjang X/XI/XII"
            >
              {normalizingJenjang ? <i className="fas fa-circle-notch fa-spin" /> : <i className="fas fa-wand-magic-sparkles" />}
              {normalizingJenjang ? 'Normalisasi...' : 'Normalisasi Jenjang'}
            </button>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 h-8 px-2.5 text-xs font-semibold">
            <i className="fas fa-layer-group" />
            {items.length} Data
          </span>
        </div>
      </div>

      {!isKepalaSekolah && showForm && (
        <div className="dash-card p-0 flex-shrink-0 max-h-[68vh] flex flex-col">
          <div className="flex-shrink-0 flex items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2.5 bg-white">
            <h2 className="font-bold text-slate-700 text-xs sm:text-sm font-heading flex items-center gap-2">
              <i className="fas fa-pen-to-square text-blue-500" />
              {editingId ? 'Edit Kisi-Kisi Soal' : 'Tambah Kisi-Kisi Soal'}
            </h2>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center text-xs cursor-pointer"
              title="Tutup form"
            >
              <i className="fas fa-times" />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Mata Pelajaran</label>
              <select
                value={form.subject}
                onChange={e => setForm(prev => ({
                  ...prev,
                  subject: e.target.value,
                  ...(isGuru
                    ? {
                      bankId: '',
                      soal: '',
                      opsiJawaban: '',
                      kunciJawaban: '',
                      bentukSoal: 'PG',
                      nomorSoal: '',
                      bobot: '0',
                    }
                    : {}),
                }))}
                className="input-modern h-8 py-1 text-xs"
              >
                <option value="">Pilih Mapel</option>
                {listMapel.map(mapel => <option key={mapel} value={mapel}>{mapel}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Kelas</label>
              <select
                value={form.kelas}
                onChange={e => setForm(prev => ({
                  ...prev,
                  kelas: e.target.value,
                  ...(isGuru
                    ? {
                      bankId: '',
                      soal: '',
                      opsiJawaban: '',
                      kunciJawaban: '',
                      bentukSoal: 'PG',
                      nomorSoal: '',
                      bobot: '0',
                    }
                    : {}),
                }))}
                className="input-modern h-8 py-1 text-xs"
              >
                <option value="">Pilih Kelas</option>
                {listKelas.map(kelas => <option key={kelas} value={kelas}>{kelas}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Level Kognitif</label>
              <select
                value={form.levelKognitif}
                onChange={e => setForm(prev => ({ ...prev, levelKognitif: e.target.value }))}
                className="input-modern h-8 py-1 text-xs"
              >
                {['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map(level => <option key={level} value={level}>{level}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Tujuan Pembelajaran</label>
              <textarea
                value={form.tujuanPembelajaran}
                onChange={e => setForm(prev => ({ ...prev, tujuanPembelajaran: e.target.value }))}
                className="input-modern min-h-[54px] py-1.5 text-xs"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Materi Pokok</label>
              <textarea
                value={form.materiPokok}
                onChange={e => setForm(prev => ({ ...prev, materiPokok: e.target.value }))}
                className="input-modern min-h-[54px] py-1.5 text-xs"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Indikator Soal</label>
              <textarea
                value={form.indikatorSoal}
                onChange={e => setForm(prev => ({ ...prev, indikatorSoal: e.target.value }))}
                className="input-modern min-h-[54px] py-1.5 text-xs"
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
            {isGuru ? (
              <>
                <div className="sm:col-span-2 lg:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Nomor Soal (Tarik dari Bank Soal)</label>
                  <select
                    value={form.bankId}
                    onChange={e => applyBankQuestionToForm(e.target.value)}
                    className="input-modern h-8 py-1 text-xs"
                    disabled={!form.subject || !form.kelas || loadingBankQuestions}
                  >
                    <option value="">
                      {loadingBankQuestions
                        ? 'Memuat soal bank...'
                        : editingId
                          ? 'Pilih nomor soal bank (atau pertahankan soal lama)'
                          : 'Pilih nomor soal bank'}
                    </option>
                    {numberedBankQuestions.map((row) => (
                      <option key={row.bank_id} value={row.bank_id}>
                        #{row.nomor} [{row.type}] {shortenText(row.content, 85)}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Soal, opsi, kunci, tipe, nomor, dan bobot otomatis ditarik dari Bank Soal.
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span><span className="font-semibold text-slate-700">Bentuk:</span> {form.bentukSoal || '-'}</span>
                  <span><span className="font-semibold text-slate-700">Nomor:</span> {form.nomorSoal || '-'}</span>
                  <span><span className="font-semibold text-slate-700">Bobot:</span> {form.bentukSoal === 'Esai' ? 'Manual (Tanpa Bobot)' : (form.bobot || '0')}</span>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Soal (Otomatis)</label>
                  <textarea
                    value={form.soal}
                    readOnly
                    className="input-modern min-h-[54px] py-1.5 text-xs bg-slate-50"
                    placeholder="Pilih nomor soal dari bank..."
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Opsi Jawaban (Otomatis)</label>
                  <textarea
                    value={form.opsiJawaban}
                    readOnly
                    className="input-modern min-h-[54px] py-1.5 text-xs bg-slate-50"
                    placeholder="Opsi jawaban otomatis"
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Kunci Jawaban (Otomatis)</label>
                  <textarea
                    value={form.kunciJawaban}
                    readOnly
                    className="input-modern min-h-[54px] py-1.5 text-xs bg-slate-50"
                    placeholder="Kunci jawaban otomatis"
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Bentuk Soal</label>
                  <select
                    value={form.bentukSoal}
                    onChange={e => {
                      const nextType = e.target.value;
                      setForm(prev => ({
                        ...prev,
                        bentukSoal: nextType,
                        bobot: nextType === 'Esai' ? '0' : prev.bobot,
                      }));
                    }}
                    className="input-modern h-8 py-1 text-xs"
                  >
                    {['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai'].map(type => <option key={type} value={type}>{type}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Nomor Soal</label>
                  <input
                    type="text"
                    value={form.nomorSoal}
                    onChange={e => setForm(prev => ({ ...prev, nomorSoal: e.target.value }))}
                    className="input-modern h-8 py-1 text-xs"
                    placeholder="Contoh: 1-5"
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                    Bobot {form.bentukSoal === 'Esai' && <span className="text-amber-600 font-normal">(nilai manual)</span>}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    disabled={form.bentukSoal === 'Esai'}
                    value={form.bentukSoal === 'Esai' ? '' : form.bobot}
                    onChange={e => setForm(prev => ({ ...prev, bobot: e.target.value }))}
                    placeholder={form.bentukSoal === 'Esai' ? 'Esai: dinilai manual' : '0'}
                    className={`input-modern h-8 py-1 text-xs ${form.bentukSoal === 'Esai' ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Soal</label>
                  <textarea
                    value={form.soal}
                    onChange={e => setForm(prev => ({ ...prev, soal: e.target.value }))}
                    className="input-modern min-h-[54px] py-1.5 text-xs"
                    placeholder="Tuliskan isi soal..."
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Opsi Jawaban</label>
                  <textarea
                    value={form.opsiJawaban}
                    onChange={e => setForm(prev => ({ ...prev, opsiJawaban: e.target.value }))}
                    className="input-modern min-h-[54px] py-1.5 text-xs"
                    placeholder={'Contoh:\nA. ...\nB. ...\nC. ...\nD. ...'}
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Kunci Jawaban</label>
                  <input
                    type="text"
                    value={form.kunciJawaban}
                    onChange={e => setForm(prev => ({ ...prev, kunciJawaban: e.target.value }))}
                    className="input-modern h-8 py-1 text-xs"
                    placeholder="Contoh: B atau penjelasan jawaban"
                    style={{ userSelect: 'text' } as React.CSSProperties}
                  />
                </div>
              </>
            )}
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Catatan</label>
              <input
                type="text"
                value={form.catatan}
                onChange={e => setForm(prev => ({ ...prev, catatan: e.target.value }))}
                className="input-modern h-8 py-1 text-xs"
                placeholder="Catatan opsional..."
                style={{ userSelect: 'text' } as React.CSSProperties}
              />
            </div>
          </div>
          <div className="flex-shrink-0 px-3.5 py-2.5 border-t border-slate-100 bg-slate-50/90 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={saveKisiKisi}
              disabled={saving}
              className="btn-primary h-8 px-3.5 text-xs disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {saving ? <i className="fas fa-circle-notch fa-spin" /> : <i className="fas fa-save" />}
              {editingId ? 'Simpan Perubahan' : 'Simpan Kisi-kisi'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="h-8 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
            >
              {editingId ? 'Batal Edit' : 'Batal'}
            </button>
          </div>
        </div>
      )}

      <div className="dash-card dash-card-table flex-1 min-h-0 flex flex-col">
        <div className="flex-shrink-0 p-2.5 border-b border-slate-100 bg-white/95 z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter Mapel"
              value={filterSubject}
              onChange={e => setFilterSubject(e.target.value)}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700 min-w-[140px]"
            >
              {listMapel.length !== 1 && <option value="">Semua Mapel</option>}
              {listMapel.map(mapel => <option key={mapel} value={mapel}>{mapel}</option>)}
            </select>
            <select
              aria-label="Filter Kelas"
              value={filterKelas}
              onChange={e => setFilterKelas(e.target.value)}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700 min-w-[120px]"
            >
              {listKelas.length !== 1 && <option value="">Semua Kelas</option>}
              {listKelas.map(kelas => <option key={kelas} value={kelas}>{kelas}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            {!isKepalaSekolah && selectedVisibleKisiIds.length > 0 && (
              <button
                type="button"
                onClick={() => { void deleteSelectedKisiKisi(); }}
                disabled={deletingBulk}
                className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <i className={`fas ${deletingBulk ? 'fa-circle-notch fa-spin' : 'fa-trash'}`} />
                {deletingBulk ? 'Menghapus...' : `Hapus Terpilih (${selectedVisibleKisiIds.length})`}
              </button>
            )}
            <button
              onClick={() => session && loadItems(session, filterSubject, filterKelas)}
              className="h-8 px-3 rounded-lg border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <i className="fas fa-rotate-right" />
              Muat Ulang
            </button>
            <button
              onClick={downloadKisiKisiDoc}
              disabled={downloading}
              className="h-8 px-3 rounded-lg border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {downloading ? <><i className="fas fa-circle-notch fa-spin" /> Menyiapkan...</> : <><i className="fas fa-download" /> Download Dokumen</>}
            </button>
            <button
              onClick={printKisiKisiA4}
              className="h-8 px-3 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold inline-flex items-center gap-1.5"
              title="Cetak atau Simpan PDF ukuran A4 penuh"
            >
              <i className="fas fa-print" />
              Cetak A4
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-center text-slate-400 flex-1 min-h-0 flex items-center justify-center">
            <i className="fas fa-circle-notch fa-spin text-2xl" />
          </div>
        ) : items.length === 0 ? (
          <div className="p-6 text-center text-slate-400 text-sm flex-1 min-h-0 flex items-center justify-center flex-col">
            <i className="fas fa-inbox text-2xl mb-2 block" />
            Belum ada data kisi-kisi pada filter ini.
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
            <table className={`table-modern ${isKepalaSekolah ? 'min-w-[1240px]' : 'min-w-[1320px]'}`}>
              <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                <tr>
                  {!isKepalaSekolah && (
                    <th className="w-10 text-center">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua kisi-kisi"
                        checked={isAllKisiSelected}
                        disabled={selectableKisiIds.length === 0 || deletingBulk}
                        onChange={toggleSelectAllKisi}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-red-600 accent-red-600 cursor-pointer disabled:opacity-35"
                      />
                    </th>
                  )}
                  <th>No</th>
                  <th>Mapel</th>
                  <th>Kelas</th>
                  <th>Tujuan</th>
                  <th>Materi</th>
                  <th>Indikator</th>
                  <th>Soal</th>
                  <th>Opsi Jawaban</th>
                  <th>Kunci</th>
                  <th>Level</th>
                  <th>Bentuk</th>
                  <th>Nomor</th>
                  <th>Bobot</th>
                  <th>Input Oleh</th>
                  {!isKepalaSekolah && <th>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const canSelect = !isKepalaSekolah && (!isGuru || normalizeText(item.created_by) === normalizeText(session.userID));
                  const isChecked = canSelect && selectedKisiIds.has(item.kisi_id);
                  return (
                  <tr key={item.kisi_id} className={isChecked ? 'bg-red-50/50' : ''}>
                    {!isKepalaSekolah && (
                      <td className="text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih kisi-kisi ${idx + 1}`}
                          checked={isChecked}
                          disabled={!canSelect || deletingBulk}
                          onChange={() => toggleSelectKisi(item.kisi_id)}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-red-600 accent-red-600 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                        />
                      </td>
                    )}
                    <td>{idx + 1}</td>
                    <td>{item.subject}</td>
                    <td>{item.kelas}</td>
                    <td className="text-xs text-slate-600 max-w-[220px]">{item.tujuan_pembelajaran}</td>
                    <td className="text-xs text-slate-600 max-w-[220px]">{item.materi_pokok}</td>
                    <td className="text-xs text-slate-600 max-w-[220px]">{item.indikator_soal}</td>
                    <td className="text-xs text-slate-600 max-w-[240px] whitespace-pre-wrap">{item.soal || '-'}</td>
                    <td className="text-xs text-slate-600 max-w-[220px] whitespace-pre-wrap">{item.opsi_jawaban || '-'}</td>
                    <td className="text-xs text-slate-700 font-semibold max-w-[150px] whitespace-pre-wrap">{item.kunci_jawaban || '-'}</td>
                    <td>{item.level_kognitif}</td>
                    <td>{item.bentuk_soal}</td>
                    <td>{item.nomor_soal || '-'}</td>
                    <td>{item.bentuk_soal === 'Esai' ? 'Manual' : (item.bobot ?? 0)}</td>
                    <td>{item.created_by_name || item.created_by || '-'}</td>
                    {!isKepalaSekolah && (
                      <td>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => startEdit(item)}
                            className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50"
                            title="Edit"
                          >
                            <i className="fas fa-edit" />
                          </button>
                          <button
                            onClick={() => deleteKisiKisi(item.kisi_id)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                            title="Hapus"
                          >
                            <i className="fas fa-trash" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
