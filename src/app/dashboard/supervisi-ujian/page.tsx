'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { SessionUser } from '@/types';
import { extractJenjangKelas, parseClassCsv } from '@/lib/class-utils';
import { createAuthHeaders, isSuperAdminAccount } from '@/lib/role-access';
import { openPrintableReport } from '@/lib/admin-report-print';
import {
  extractConfigMap,
  getJenisUjianShortLabel,
  pickNonEmptyString,
  resolveActiveJenisUjian,
} from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import {
  buildDefaultSupervisiItems,
  normalizeSupervisiItems,
  SUPERVISI_COMPONENTS,
  SupervisiItemKey,
  SupervisiItemsMap,
} from '@/lib/supervisi-instrumen';

type SupervisiTeacher = {
  user_id: string;
  nama: string;
  nip: string;
  mapel: string;
  kelas: string;
  kisi_count?: number;
  bank_count?: number;
};

type SupervisiRecord = {
  teacher_user_id: string;
  teacher_name: string;
  assessor_user_id: string;
  assessor_name: string;
  items: SupervisiItemsMap;
  total_score: number;
  max_score: number;
  supervisi_kelas?: string;
  supervisi_mapel?: string;
  supervisi_place: string;
  supervisi_date: string | null;
  feedback_text: string;
  follow_up_text: string;
  created_at: string;
  updated_at: string;
};

type SupervisiLoadResponse = {
  success: boolean;
  message?: string;
  teachers?: SupervisiTeacher[];
  records?: SupervisiRecord[];
};

type SupervisiSaveResponse = {
  success: boolean;
  message?: string;
  record?: SupervisiRecord;
};

function formatDateTime(raw: string): string {
  if (!raw) return '-';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString('id-ID', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateOnly(raw: string): string {
  if (!raw) return '-';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString('id-ID', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatSupervisiMoment(place: string, dateOnly: string): string {
  const safePlace = String(place || '').trim();
  const safeDate = String(dateOnly || '').trim();
  const dateText = safeDate ? formatDateOnly(`${safeDate}T00:00:00`) : '';
  if (safePlace && dateText) return `${safePlace}, ${dateText}`;
  if (safePlace) return safePlace;
  if (dateText) return dateText;
  return 'Belum diisi';
}

function scorePredicate(total: number, max: number): string {
  if (max <= 0) return '-';
  const pct = (total / max) * 100;
  if (pct >= 90) return 'Amat Baik';
  if (pct >= 76) return 'Baik';
  if (pct >= 61) return 'Cukup';
  return 'Kurang';
}

function mapRecordsByTeacher(records: SupervisiRecord[]) {
  return records.reduce((acc, record) => {
    acc[record.teacher_user_id] = {
      ...record,
      items: normalizeSupervisiItems(record.items),
      feedback_text: String(record.feedback_text || ''),
      follow_up_text: String(record.follow_up_text || ''),
    };
    return acc;
  }, {} as Record<string, SupervisiRecord>);
}

export default function SupervisiUjianPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [teachers, setTeachers] = useState<SupervisiTeacher[]>([]);
  const [recordsByTeacher, setRecordsByTeacher] = useState<Record<string, SupervisiRecord>>({});
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [formItems, setFormItems] = useState<SupervisiItemsMap>(buildDefaultSupervisiItems());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloadingDoc, setDownloadingDoc] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [supervisiKelas, setSupervisiKelas] = useState('');
  const [supervisiMapel, setSupervisiMapel] = useState('');
  const [configClasses, setConfigClasses] = useState<string[]>([]);
  const [configSubjects, setConfigSubjects] = useState<string[]>([]);
  const [supervisiPlace, setSupervisiPlace] = useState('');
  const [supervisiDate, setSupervisiDate] = useState('');
  const [feedbackText, setFeedbackText] = useState('');
  const [followUpText, setFollowUpText] = useState('');
  const [examShortLabel, setExamShortLabel] = useState('');
  const [schoolName, setSchoolName] = useState('SMA NEGERI 1 SUMBERASIH');
  const [showRecapModal, setShowRecapModal] = useState(false);
  const [exportingRecap, setExportingRecap] = useState(false);

  const isKepalaSekolah =
    session?.role === 'Kepala Sekolah' || isSuperAdminAccount(session?.role, session?.userID);
  const canEdit = isKepalaSekolah;
  const selectedTeacher = useMemo(
    () => teachers.find((teacher) => teacher.user_id === selectedTeacherId) || null,
    [teachers, selectedTeacherId]
  );
  const kelasIdentityOptions = useMemo(() => {
    const teacherRaw = selectedTeacher?.kelas && selectedTeacher.kelas !== '-' ? selectedTeacher.kelas : '';
    const teacherTokens = parseClassCsv(teacherRaw);
    const baseJenjang = ['X', 'XI', 'XII'];
    const teacherJenjang = teacherTokens
      .map((item) => extractJenjangKelas(item))
      .filter((item): item is 'X' | 'XI' | 'XII' => Boolean(item));
    const configJenjang = configClasses
      .map((item) => extractJenjangKelas(item))
      .filter((item): item is 'X' | 'XI' | 'XII' => Boolean(item));

    const combined = Array.from(
      new Set([
        ...baseJenjang,
        ...teacherJenjang,
        ...configJenjang,
        ...teacherTokens,
      ])
    ).filter(Boolean);

    const priority = (val: string) => {
      if (val === 'X') return 0;
      if (val === 'XI') return 1;
      if (val === 'XII') return 2;
      return 3;
    };

    return combined.sort((a, b) => {
      const pa = priority(a);
      const pb = priority(b);
      if (pa !== pb) return pa - pb;
      return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
    });
  }, [selectedTeacher, configClasses]);
  const mapelIdentityOptions = useMemo(() => {
    const teacherRaw = selectedTeacher?.mapel && selectedTeacher.mapel !== '-' ? selectedTeacher.mapel : '';
    const teacherMapels = parseClassCsv(teacherRaw);
    return Array.from(new Set([...teacherMapels, ...configSubjects]))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
  }, [selectedTeacher, configSubjects]);
  const selectedRecord = selectedTeacherId ? recordsByTeacher[selectedTeacherId] || null : null;
  const componentScores = useMemo(() => {
    return SUPERVISI_COMPONENTS.map((component) => {
      const total = component.items.reduce((sum, item) => {
        const row = formItems[item.key];
        if (!row?.checked) return sum;
        return sum + Number(row.score || 0);
      }, 0);
      const max = component.items.length * 4;
      return {
        code: component.code,
        title: component.title,
        total,
        max,
        indicatorCount: component.items.length,
      };
    });
  }, [formItems]);
  const finalScoreTotal = useMemo(
    () => componentScores.reduce((sum, component) => sum + component.total, 0),
    [componentScores]
  );
  const finalScoreMax = useMemo(
    () => componentScores.reduce((sum, component) => sum + component.max, 0),
    [componentScores]
  );
  const recapRows = useMemo(() => {
    const maxDefault = SUPERVISI_COMPONENTS.reduce((sum, c) => sum + c.items.length * 4, 0);
    return teachers.map((t) => {
      const rec = recordsByTeacher[t.user_id];
      const total = rec ? Number(rec.total_score || 0) : 0;
      const max = rec ? Number(rec.max_score || maxDefault) : maxDefault;
      const pct = max > 0 && rec ? Math.round((total / max) * 100) : null;
      return {
        user_id: t.user_id,
        nama: t.nama,
        nip: t.nip || '-',
        mapel: t.mapel || '-',
        kelas: t.kelas || '-',
        kisiCount: Number(t.kisi_count || 0),
        bankCount: Number(t.bank_count || 0),
        assessed: Boolean(rec),
        totalScore: rec ? total : null,
        maxScore: max,
        predikat: rec ? scorePredicate(total, max) : 'Belum Dinilai',
        pct,
        tanggal: rec?.supervisi_date ? formatDateOnly(`${rec.supervisi_date}T00:00:00`) : '-',
      };
    });
  }, [teachers, recordsByTeacher]);

  const recapSummary = useMemo(() => {
    const assessed = recapRows.filter((r) => r.assessed);
    const avgScore =
      assessed.length > 0
        ? (assessed.reduce((s, r) => s + Number(r.totalScore || 0), 0) / assessed.length).toFixed(1)
        : '-';
    return {
      total: recapRows.length,
      assessed: assessed.length,
      pending: Math.max(0, recapRows.length - assessed.length),
      avgScore,
    };
  }, [recapRows]);

  function printRecapAllTeachers() {
    const ok = openPrintableReport<(typeof recapRows)[number]>({
      title: 'REKAPITULASI SUPERVISI SOAL GURU',
      subtitle: `UJIAN ${examShortLabel || 'SEKOLAH'} - ${schoolName.toUpperCase()}`,
      schoolName: schoolName.toUpperCase(),
      jenisUjian: examShortLabel || 'UJIAN',
      filtersSummary: [{ label: 'Cakupan', value: 'Seluruh Guru Pengampu' }],
      statsSummary: [
        { label: 'Total Guru', value: recapSummary.total },
        { label: 'Sudah Dinilai', value: recapSummary.assessed },
        { label: 'Belum Dinilai', value: recapSummary.pending },
        { label: 'Rata-Rata Skor', value: recapSummary.avgScore },
      ],
      columns: [
        { header: 'No', align: 'center', width: '28px', render: (_, idx) => String(idx + 1) },
        { header: 'Nama Guru', render: (r) => r.nama },
        { header: 'NIP', width: '110px', render: (r) => r.nip },
        { header: 'Mata Pelajaran', render: (r) => r.mapel },
        { header: 'Kelas', render: (r) => r.kelas },
        { header: 'Kisi/Bank', align: 'center', width: '68px', render: (r) => `${r.kisiCount}/${r.bankCount}` },
        { header: 'Skor', align: 'center', width: '60px', render: (r) => (r.totalScore !== null ? `${r.totalScore}/${r.maxScore}` : '-') },
        { header: 'Predikat', align: 'center', width: '85px', render: (r) => r.predikat },
        { header: 'Tanggal', width: '95px', render: (r) => r.tanggal },
      ],
      rows: recapRows,
      footerNote: 'Dicetak dari menu Supervisi Soal.',
    });
    if (!ok) alert('Popup diblokir browser. Izinkan popup untuk mencetak atau menyimpan PDF.');
  }

  async function downloadRecapExcel() {
    if (!session || recapRows.length === 0) return;
    setExportingRecap(true);
    try {
      const res = await fetch('/api/analisis-ujian/export-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          sheetName: 'Rekap Supervisi',
          fileName: `rekap_supervisi_soal_${String(examShortLabel || 'ujian').toLowerCase().replace(/\s+/g, '_')}.xlsx`,
          title: 'REKAPITULASI SUPERVISI SOAL GURU',
          subtitle: `UJIAN ${examShortLabel || 'SEKOLAH'} - ${schoolName.toUpperCase()}`,
          schoolName: schoolName.toUpperCase(),
          filtersSummary: [
            { label: 'Total Guru', value: String(recapSummary.total) },
            { label: 'Sudah Dinilai', value: String(recapSummary.assessed) },
          ],
          headers: ['No', 'Nama Guru', 'NIP', 'Mata Pelajaran', 'Kelas', 'Kisi-Kisi', 'Bank Soal', 'Skor', 'Skor Maks', 'Predikat', 'Tanggal'],
          rows: recapRows.map((r, idx) => [
            idx + 1,
            r.nama,
            r.nip,
            r.mapel,
            r.kelas,
            r.kisiCount,
            r.bankCount,
            r.totalScore ?? '-',
            r.maxScore,
            r.predikat,
            r.tanggal,
          ]),
        }),
      });
      if (!res.ok) {
        alert('Gagal mengunduh rekap Excel supervisi.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rekap_supervisi_soal_${String(examShortLabel || 'ujian').toLowerCase().replace(/\s+/g, '_')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('Terjadi kesalahan saat mengunduh rekap Excel.');
    } finally {
      setExportingRecap(false);
    }
  }

  const assessorDisplayName = selectedRecord?.assessor_name || (isKepalaSekolah ? session?.username || '' : '');
  const activeSupervisiPlace = canEdit ? supervisiPlace : selectedRecord?.supervisi_place || '';
  const activeSupervisiDate = canEdit ? supervisiDate : selectedRecord?.supervisi_date || '';

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const parsed = JSON.parse(raw) as SessionUser;
    setSession(parsed);
  }, []);

  useEffect(() => {
    if (!session) return;
    if (
      session.role !== 'Guru' &&
      session.role !== 'Kepala Sekolah' &&
      !isSuperAdminAccount(session.role, session.userID)
    ) {
      setLoading(false);
      return;
    }
    void loadData(session);
  }, [session]);

  useEffect(() => {
    if (!selectedTeacherId) {
      setFormItems(buildDefaultSupervisiItems());
      setSupervisiKelas('');
      setSupervisiMapel('');
      setSupervisiPlace('');
      setSupervisiDate('');
      setFeedbackText('');
      setFollowUpText('');
      return;
    }
    const existing = recordsByTeacher[selectedTeacherId];
    setFormItems(existing ? normalizeSupervisiItems(existing.items) : buildDefaultSupervisiItems());
    const teacherObj = teachers.find((teacher) => teacher.user_id === selectedTeacherId);
    const teacherTokens = parseClassCsv(teacherObj?.kelas && teacherObj.kelas !== '-' ? teacherObj.kelas : '');
    const teacherJenjangList = Array.from(
      new Set(
        teacherTokens
          .map((item) => extractJenjangKelas(item))
          .filter((item): item is 'X' | 'XI' | 'XII' => Boolean(item))
      )
    );
    const defaultKelas =
      existing?.supervisi_kelas ||
      (teacherJenjangList.length === 1 ? teacherJenjangList[0] : '') ||
      (teacherObj?.kelas && teacherObj.kelas !== '-' ? teacherObj.kelas : '');
    const teacherMapels = parseClassCsv(teacherObj?.mapel && teacherObj.mapel !== '-' ? teacherObj.mapel : '');
    const defaultMapel =
      existing?.supervisi_mapel ||
      (teacherMapels.length === 1 ? teacherMapels[0] : '');
    setSupervisiKelas(defaultKelas);
    setSupervisiMapel(defaultMapel);
    setSupervisiPlace(existing?.supervisi_place || '');
    setSupervisiDate(existing?.supervisi_date || '');
    setFeedbackText(existing?.feedback_text || '');
    setFollowUpText(existing?.follow_up_text || '');
  }, [selectedTeacherId, recordsByTeacher, teachers]);

  async function loadData(currentSession: SessionUser) {
    setLoading(true);
    setErrorMessage('');
    try {
      const [res, cfgPayload] = await Promise.all([
        fetch('/api/supervisi-ujian', { headers: createAuthHeaders(currentSession) }),
        fetchAppConfigClient(),
      ]);
      if (cfgPayload) {
        const cfgMap = extractConfigMap(cfgPayload);
        const activeJenis = resolveActiveJenisUjian(cfgMap);
        setExamShortLabel(getJenisUjianShortLabel(activeJenis));
        setSchoolName(pickNonEmptyString(cfgMap.app_name, 'SMA NEGERI 1 SUMBERASIH'));
        const listKelasRaw = Array.isArray(cfgPayload?.listKelas)
          ? cfgPayload.listKelas
          : parseClassCsv(cfgMap.list_kelas || '');
        setConfigClasses(listKelasRaw.map((item: unknown) => String(item || '').trim()).filter(Boolean));
        const listMapelRaw = Array.isArray(cfgPayload?.listMapel)
          ? cfgPayload.listMapel
          : parseClassCsv(cfgMap.list_mapel || '');
        setConfigSubjects(listMapelRaw.map((item: unknown) => String(item || '').trim()).filter(Boolean));
      }
      const data = (await res.json()) as SupervisiLoadResponse;
      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Gagal memuat data supervisi soal.');
        setTeachers([]);
        setRecordsByTeacher({});
        setSelectedTeacherId('');
        return;
      }

      const nextTeachers = Array.isArray(data.teachers) ? data.teachers : [];
      const nextRecords = mapRecordsByTeacher(Array.isArray(data.records) ? data.records : []);
      setTeachers(nextTeachers);
      setRecordsByTeacher(nextRecords);

      if (currentSession.role === 'Guru') {
        setSelectedTeacherId(currentSession.userID);
      } else {
        setSelectedTeacherId((prev) => {
          if (prev && nextTeachers.some((teacher) => teacher.user_id === prev)) return prev;
          return nextTeachers[0]?.user_id || '';
        });
      }
    } catch {
      setErrorMessage('Terjadi kesalahan saat memuat data supervisi soal.');
      setTeachers([]);
      setRecordsByTeacher({});
      setSelectedTeacherId('');
    } finally {
      setLoading(false);
    }
  }

  function handleToggleChecked(key: SupervisiItemKey, checked: boolean) {
    if (!canEdit) return;
    setFormItems((prev) => {
      const current = prev[key];
      const nextScore = checked ? Math.max(1, Number(current?.score || 1)) : 0;
      return {
        ...prev,
        [key]: { checked, score: nextScore },
      };
    });
  }

  function handleScoreChange(key: SupervisiItemKey, scoreRaw: string) {
    if (!canEdit) return;
    const parsed = Number(scoreRaw);
    const score = Number.isFinite(parsed) && parsed >= 1 && parsed <= 4 ? Math.floor(parsed) : 0;
    setFormItems((prev) => {
      const current = prev[key];
      if (!current?.checked) {
        return {
          ...prev,
          [key]: { checked: false, score: 0 },
        };
      }
      return {
        ...prev,
        [key]: { checked: true, score: score || 1 },
      };
    });
  }

  async function saveSupervisi() {
    if (!session || !canEdit) return;
    if (!selectedTeacherId) {
      alert('Pilih guru yang akan dinilai terlebih dahulu.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/supervisi-ujian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          teacherUserId: selectedTeacherId,
          items: formItems,
          supervisiKelas,
          supervisiMapel,
          supervisiPlace,
          supervisiDate,
          feedbackText,
          followUpText,
        }),
      });
      const data = (await res.json()) as SupervisiSaveResponse;
      if (!res.ok || !data.success || !data.record) {
        alert(data.message || 'Gagal menyimpan hasil supervisi.');
        return;
      }

      setRecordsByTeacher((prev) => ({
        ...prev,
        [selectedTeacherId]: {
          ...data.record!,
          items: normalizeSupervisiItems(data.record!.items),
          feedback_text: String(data.record!.feedback_text || ''),
          follow_up_text: String(data.record!.follow_up_text || ''),
        },
      }));
      alert('Hasil supervisi berhasil disimpan.');
    } catch {
      alert('Terjadi kesalahan saat menyimpan hasil supervisi.');
    } finally {
      setSaving(false);
    }
  }

  async function downloadDokumen() {
    if (!session || !selectedTeacherId) return;
    setDownloadingDoc(true);
    try {
      const res = await fetch('/api/supervisi-ujian/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userID: session.userID,
          token: session.token,
          teacherUserId: selectedTeacherId,
          selectedKelas: supervisiKelas,
          selectedMapel: supervisiMapel,
        }),
      });
      if (!res.ok) {
        let message = 'Gagal mengunduh dokumen supervisi.';
        try {
          const data = await res.json();
          message = data.message || message;
        } catch {
          // abaikan parse json error
        }
        alert(message);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const contentDisposition = res.headers.get('content-disposition') || '';
      const match = contentDisposition.match(/filename=\"([^\"]+)\"/i);
      const filename = match?.[1] || 'supervisi_soal.docx';
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('Terjadi kesalahan saat mengunduh dokumen supervisi.');
    } finally {
      setDownloadingDoc(false);
    }
  }

  if (!session) {
    return (
      <div className="min-h-[40vh] flex items-center justify-center">
        <i className="fas fa-circle-notch fa-spin text-2xl text-blue-500" />
      </div>
    );
  }

  if (session.role !== 'Guru' && !isKepalaSekolah) {
    return (
      <div className="dash-card p-6 text-center text-slate-500">
        Menu Supervisi Soal hanya tersedia untuk Super Admin, Kepala Sekolah, dan Guru.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2.5 fade-in pb-1">
      <div className="dash-card p-2.5 sm:p-3.5 space-y-2.5 flex-shrink-0">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <p className="text-[10px] tracking-[0.18em] font-bold text-slate-400 uppercase">
              {`UJIAN ${examShortLabel || 'SEKOLAH'} ${schoolName.toUpperCase()}`}
            </p>
            <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading leading-tight">
              Supervisi Soal
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isKepalaSekolah
                ? 'Ceklis instrumen supervisi administrasi & kualitas soal (skala 1–4 per indikator).'
                : 'Hasil supervisi administrasi dan kualitas soal dari Kepala Sekolah.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
            {isKepalaSekolah && (
              <button
                type="button"
                onClick={() => setShowRecapModal(true)}
                disabled={loading || teachers.length === 0}
                className="h-8 px-3 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold disabled:opacity-50"
                title="Lihat rekap hasil supervisi seluruh guru"
              >
                <i className="fas fa-table-list mr-1" /> Rekap Semua Guru ({recapSummary.assessed}/{recapSummary.total})
              </button>
            )}
            <button
              onClick={() => session && loadData(session)}
              disabled={loading}
              className="h-8 px-3 rounded-lg border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 text-xs font-semibold disabled:opacity-50"
            >
              {loading ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Memuat...</> : <><i className="fas fa-rotate-right mr-1" /> Muat Ulang</>}
            </button>
            <button
              onClick={downloadDokumen}
              disabled={!selectedTeacherId || downloadingDoc}
              className="h-8 px-3 rounded-lg border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold disabled:opacity-50"
            >
              {downloadingDoc ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Menyiapkan...</> : <><i className="fas fa-download mr-1" /> Download</>}
            </button>
            {canEdit && (
              <button
                onClick={saveSupervisi}
                disabled={saving || !selectedTeacherId}
                className="btn-primary h-8 px-3 text-xs disabled:opacity-50"
              >
                {saving ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Menyimpan...</> : <><i className="fas fa-save mr-1" /> Simpan</>}
              </button>
            )}
          </div>
        </div>

        {isKepalaSekolah ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Pilih Guru Yang Dinilai</label>
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="input-modern h-8 text-xs py-1"
              >
                <option value="">Pilih Guru</option>
                {teachers.map((teacher) => (
                  <option key={teacher.user_id} value={teacher.user_id}>
                    {teacher.nama}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Tempat Supervisi</label>
              <input
                type="text"
                value={supervisiPlace}
                onChange={(e) => setSupervisiPlace(e.target.value)}
                className="input-modern h-8 text-xs py-1"
                placeholder="Contoh: Sumberasih"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Tanggal Supervisi</label>
              <input
                type="date"
                value={supervisiDate}
                onChange={(e) => setSupervisiDate(e.target.value)}
                className="input-modern h-8 text-xs py-1"
              />
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-blue-100 bg-blue-50/60 px-3 py-1.5 text-xs text-blue-800">
            Guru: <strong>{selectedTeacher?.nama || session.username}</strong>
          </div>
        )}

        {errorMessage && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {errorMessage}
          </div>
        )}
      </div>

      {loading ? (
        <div className="dash-card p-6 text-center text-slate-400">
          <i className="fas fa-circle-notch fa-spin text-2xl" />
        </div>
      ) : !selectedTeacherId ? (
        <div className="dash-card p-6 text-center text-slate-400 text-sm">
          <i className="fas fa-clipboard-list text-2xl mb-2 block" />
          {isKepalaSekolah ? 'Pilih guru terlebih dahulu untuk mulai supervisi.' : 'Data supervisi belum tersedia.'}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
          <div className="dash-card p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
              <h2 className="text-xs font-bold text-slate-700 font-heading uppercase tracking-wider">Data Identitas</h2>
              <p className="text-[11px] text-slate-500">Terakhir diperbarui: {formatDateTime(selectedRecord?.updated_at || '')}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 text-slate-600">
                <span className="font-semibold text-slate-700">Kesiapan Perangkat Guru:</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200">
                  <i className="fas fa-list-check text-blue-600 text-[10px]" />
                  Kisi-Kisi: <strong className="text-slate-800">{selectedTeacher?.kisi_count ?? 0}</strong> butir
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200">
                  <i className="fas fa-database text-purple-600 text-[10px]" />
                  Bank Soal: <strong className="text-slate-800">{selectedTeacher?.bank_count ?? 0}</strong> butir
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Link href="/dashboard/kisi-kisi" prefetch={false} className="text-[11px] font-semibold text-blue-700 hover:underline">
                  Buka Administrasi Soal
                </Link>
                <span className="text-slate-300">|</span>
                <Link href="/dashboard/bank-soal" prefetch={false} className="text-[11px] font-semibold text-purple-700 hover:underline">
                  Buka Bank Soal
                </Link>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 text-xs">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Nama:</span>
                <span className="text-slate-800 truncate">{selectedTeacher?.nama || '-'}</span>
              </div>
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">NIP:</span>
                <span className="text-slate-800 truncate">{selectedTeacher?.nip || '-'}</span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Mapel:</span>
                {canEdit ? (
                  <select
                    aria-label="Pilih Mapel Identitas Supervisi"
                    value={supervisiMapel}
                    onChange={(e) => setSupervisiMapel(e.target.value)}
                    className="input-modern h-7 text-xs py-0.5 px-2 max-w-[210px] font-medium"
                  >
                    <option value="">
                      {selectedTeacher?.mapel && selectedTeacher.mapel !== '-'
                        ? `Semua (${selectedTeacher.mapel})`
                        : 'Pilih Mapel'}
                    </option>
                    {mapelIdentityOptions.map((mapelOpt) => (
                      <option key={mapelOpt} value={mapelOpt}>
                        {mapelOpt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-slate-800 truncate">{selectedRecord?.supervisi_mapel || selectedTeacher?.mapel || '-'}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Kelas:</span>
                {canEdit ? (
                  <select
                    aria-label="Pilih Kelas Identitas Supervisi"
                    value={supervisiKelas}
                    onChange={(e) => setSupervisiKelas(e.target.value)}
                    className="input-modern h-7 text-xs py-0.5 px-2 max-w-[180px] font-medium"
                  >
                    <option value="">
                      {selectedTeacher?.kelas && selectedTeacher.kelas !== '-'
                        ? `Semua (${selectedTeacher.kelas})`
                        : 'Pilih Kelas'}
                    </option>
                    {kelasIdentityOptions.map((kelasOpt) => (
                      <option key={kelasOpt} value={kelasOpt}>
                        Kelas {kelasOpt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-slate-800 truncate">{selectedRecord?.supervisi_kelas || selectedTeacher?.kelas || '-'}</span>
                )}
              </div>
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Penilai:</span>
                <span className="text-slate-800 truncate">{assessorDisplayName || 'Belum diisi'}</span>
              </div>
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Waktu/Tempat:</span>
                <span className="text-slate-800 truncate">{formatSupervisiMoment(activeSupervisiPlace, activeSupervisiDate)}</span>
              </div>
            </div>
          </div>

          {SUPERVISI_COMPONENTS.map((component) => (
            <div key={component.code} className="dash-card p-3 space-y-2">
              <h2 className="text-xs font-bold text-slate-700 font-heading">
                Komponen {component.code}: {component.title}
              </h2>
              <div className="overflow-x-auto">
                <table className="table-modern min-w-[760px]">
                  <thead>
                    <tr>
                      <th style={{ width: 44 }}>No</th>
                      <th style={{ width: 170 }}>Instrumen Supervisi</th>
                      <th>Indikator Supervisi</th>
                      <th style={{ width: 76 }}>Ceklis</th>
                      <th style={{ width: 110 }}>Skor (1-4)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {component.items.map((item, idx) => {
                      const current = formItems[item.key];
                      return (
                        <tr key={item.key}>
                          <td>{idx + 1}</td>
                          <td className="text-xs text-slate-700 font-semibold">{item.instrument}</td>
                          <td className="text-xs text-slate-700">{item.indicator}</td>
                          <td>
                            {canEdit ? (
                              <label className="inline-flex items-center justify-center w-full cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={current.checked}
                                  onChange={(e) => handleToggleChecked(item.key as SupervisiItemKey, e.target.checked)}
                                  className="w-4 h-4 accent-blue-600"
                                />
                              </label>
                            ) : (
                              <div className="flex justify-center">
                                {current.checked ? (
                                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700">
                                    <i className="fas fa-check text-[10px]" />
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-slate-400">
                                    <i className="fas fa-minus text-[10px]" />
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td>
                            {canEdit ? (
                              <select
                                value={current.checked ? String(current.score || 1) : '0'}
                                onChange={(e) => handleScoreChange(item.key as SupervisiItemKey, e.target.value)}
                                className="input-modern h-8 text-xs py-1"
                                disabled={!current.checked}
                              >
                                <option value="0">-</option>
                                <option value="1">1</option>
                                <option value="2">2</option>
                                <option value="3">3</option>
                                <option value="4">4</option>
                              </select>
                            ) : (
                              <span className="inline-flex items-center justify-center w-full py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 font-semibold">
                                {current.checked ? current.score : '-'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          <div className="dash-card p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold text-slate-700 font-heading">Komponen IV: Jumlah Skor</h2>
              <span className="text-[11px] text-slate-500">Total = Komponen I + II + III</span>
            </div>
            <div className="overflow-x-auto">
              <table className="table-modern min-w-[460px]">
                <thead>
                  <tr>
                    <th style={{ width: 90 }}>Komponen</th>
                    <th>Rincian</th>
                    <th style={{ width: 140 }}>Skor</th>
                  </tr>
                </thead>
                <tbody>
                  {componentScores.map((component) => (
                    <tr key={`sum-${component.code}`}>
                      <td className="font-semibold text-xs">{component.code}</td>
                      <td className="text-xs">{component.indicatorCount} indikator</td>
                      <td className="text-xs">{component.total} / {component.max}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={2} className="font-bold text-xs text-slate-800">Total Seluruh Skor Komponen</td>
                    <td className="font-bold text-xs text-slate-800">{finalScoreTotal} / {finalScoreMax}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="dash-card p-3 space-y-2">
            <h2 className="text-xs font-bold text-slate-700 font-heading">Komponen V: Refleksi Supervisi</h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Umpan Balik dari Kepala Sekolah kepada Guru
                </label>
                <textarea
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  className="input-modern min-h-[80px] text-xs placeholder:text-slate-400 placeholder:italic"
                  readOnly={!canEdit}
                  placeholder="Silahkan masukkan umpan baliknya"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Rencana Tindak Lanjut oleh Guru
                </label>
                <textarea
                  value={followUpText}
                  onChange={(e) => setFollowUpText(e.target.value)}
                  className="input-modern min-h-[80px] text-xs placeholder:text-slate-400 placeholder:italic"
                  readOnly={!canEdit}
                  placeholder="Silahkan masukkan tindak lanjutnya"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {showRecapModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]" onClick={() => setShowRecapModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[88dvh] flex flex-col overflow-hidden border border-slate-200">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-800 font-heading">
                  Rekapitulasi Supervisi Soal Semua Guru
                </h2>
                <p className="text-[11px] text-slate-500">
                  Sudah dinilai: <strong>{recapSummary.assessed}</strong> / {recapSummary.total} guru • Rata-rata skor:{' '}
                  <strong>{recapSummary.avgScore}</strong>
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => void downloadRecapExcel()}
                  disabled={exportingRecap || recapRows.length === 0}
                  className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <i className={`fas ${exportingRecap ? 'fa-spinner fa-spin' : 'fa-file-excel'} mr-1`} /> Excel
                </button>
                <button
                  type="button"
                  onClick={printRecapAllTeachers}
                  disabled={recapRows.length === 0}
                  className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <i className="fas fa-print mr-1" /> Print / PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowRecapModal(false)}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold"
                >
                  Tutup
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-800 text-white sticky top-0 z-10 text-[11px] uppercase">
                  <tr>
                    <th className="px-3 py-2 text-center w-10">No</th>
                    <th className="px-3 py-2">Nama Guru</th>
                    <th className="px-3 py-2">Mata Pelajaran</th>
                    <th className="px-3 py-2">Kelas</th>
                    <th className="px-3 py-2 text-center">Kisi / Bank</th>
                    <th className="px-3 py-2 text-center">Skor</th>
                    <th className="px-3 py-2 text-center">Predikat</th>
                    <th className="px-3 py-2 text-center">Tanggal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recapRows.map((row, idx) => (
                    <tr
                      key={row.user_id}
                      onClick={() => {
                        setSelectedTeacherId(row.user_id);
                        setShowRecapModal(false);
                      }}
                      className="hover:bg-blue-50/60 cursor-pointer transition-colors"
                      title="Klik untuk membuka instrumen supervisi guru ini"
                    >
                      <td className="px-3 py-2 text-center text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-800">{row.nama}</div>
                        <div className="text-[10px] font-mono text-slate-400">{row.nip}</div>
                      </td>
                      <td className="px-3 py-2 text-slate-700">{row.mapel}</td>
                      <td className="px-3 py-2 text-slate-600">{row.kelas}</td>
                      <td className="px-3 py-2 text-center font-mono text-slate-600">
                        {row.kisiCount} / {row.bankCount}
                      </td>
                      <td className="px-3 py-2 text-center font-bold text-slate-800">
                        {row.totalScore !== null ? `${row.totalScore}/${row.maxScore}` : '-'}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            row.assessed
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border border-slate-200'
                          }`}
                        >
                          {row.predikat}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center text-slate-500">{row.tanggal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
