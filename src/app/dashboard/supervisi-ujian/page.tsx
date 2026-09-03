'use client';

import { useEffect, useMemo, useState } from 'react';
import { SessionUser } from '@/types';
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
};

type SupervisiRecord = {
  teacher_user_id: string;
  teacher_name: string;
  assessor_user_id: string;
  assessor_name: string;
  items: SupervisiItemsMap;
  total_score: number;
  max_score: number;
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
  const [supervisiPlace, setSupervisiPlace] = useState('');
  const [supervisiDate, setSupervisiDate] = useState('');
  const [feedbackText, setFeedbackText] = useState('');
  const [followUpText, setFollowUpText] = useState('');

  const isKepalaSekolah = session?.role === 'Kepala Sekolah';
  const canEdit = isKepalaSekolah;
  const selectedTeacher = useMemo(
    () => teachers.find((teacher) => teacher.user_id === selectedTeacherId) || null,
    [teachers, selectedTeacherId]
  );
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
    if (session.role !== 'Guru' && session.role !== 'Kepala Sekolah') {
      setLoading(false);
      return;
    }
    void loadData(session);
  }, [session]);

  useEffect(() => {
    if (!selectedTeacherId) {
      setFormItems(buildDefaultSupervisiItems());
      setSupervisiPlace('');
      setSupervisiDate('');
      setFeedbackText('');
      setFollowUpText('');
      return;
    }
    const existing = recordsByTeacher[selectedTeacherId];
    setFormItems(existing ? normalizeSupervisiItems(existing.items) : buildDefaultSupervisiItems());
    setSupervisiPlace(existing?.supervisi_place || '');
    setSupervisiDate(existing?.supervisi_date || '');
    setFeedbackText(existing?.feedback_text || '');
    setFollowUpText(existing?.follow_up_text || '');
  }, [selectedTeacherId, recordsByTeacher]);

  async function loadData(currentSession: SessionUser) {
    setLoading(true);
    setErrorMessage('');
    try {
      const params = new URLSearchParams({
        userID: currentSession.userID,
        token: currentSession.token,
      });
      const res = await fetch(`/api/supervisi-ujian?${params.toString()}`);
      const data = (await res.json()) as SupervisiLoadResponse;
      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Gagal memuat data supervisi ujian.');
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
      setErrorMessage('Terjadi kesalahan saat memuat data supervisi ujian.');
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
      const filename = match?.[1] || 'supervisi_ujian.docx';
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

  if (session.role !== 'Guru' && session.role !== 'Kepala Sekolah') {
    return (
      <div className="dash-card p-6 text-center text-slate-500">
        Menu Supervisi Ujian hanya tersedia untuk role Kepala Sekolah dan Guru.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-3 sm:space-y-4 fade-in pb-1">
      <div className="dash-card p-4 sm:p-5 flex-shrink-0">
        <p className="text-xs tracking-[0.2em] font-bold text-slate-500 mb-1">SUPERVISI ADMINISTRASI &amp; KUALITAS SOAL</p>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-800 font-heading">UJIAN PSAJ SMA NEGERI 1 SUMBERASIH</h1>
        <p className="text-sm text-slate-500 mt-1.5">
          {isKepalaSekolah
            ? 'Kepala Sekolah melakukan ceklis instrumen supervisi dan memberi skor skala 1-4 untuk setiap indikator.'
            : 'Guru melihat hasil supervisi administrasi dan kualitas soal yang telah diisi oleh Kepala Sekolah.'}
        </p>
      </div>

      <div className="dash-card p-4 sm:p-5 space-y-3 flex-shrink-0">
        {isKepalaSekolah ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Pilih Guru Yang Dinilai</label>
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="input-modern"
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
              <label className="block text-xs font-semibold text-slate-500 mb-1">Tempat Supervisi</label>
              <input
                type="text"
                value={supervisiPlace}
                onChange={(e) => setSupervisiPlace(e.target.value)}
                className="input-modern"
                placeholder="Contoh: Sumberasih"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">Tanggal Supervisi</label>
              <input
                type="date"
                value={supervisiDate}
                onChange={(e) => setSupervisiDate(e.target.value)}
                className="input-modern"
              />
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-sm text-blue-800">
            Guru: <strong>{selectedTeacher?.nama || session.username}</strong>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => session && loadData(session)}
            disabled={loading}
            className="px-4 py-2 rounded-xl border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50"
          >
            {loading ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Memuat...</> : <><i className="fas fa-rotate-right mr-1" /> Muat Ulang</>}
          </button>
          <button
            onClick={downloadDokumen}
            disabled={!selectedTeacherId || downloadingDoc}
            className="px-4 py-2 rounded-xl border border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50"
          >
            {downloadingDoc ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Menyiapkan...</> : <><i className="fas fa-download mr-1" /> Download Dokumen</>}
          </button>
          {canEdit && (
            <button
              onClick={saveSupervisi}
              disabled={saving || !selectedTeacherId}
              className="btn-primary px-4 py-2 disabled:opacity-50"
            >
              {saving ? <><i className="fas fa-circle-notch fa-spin mr-1" /> Menyimpan...</> : <><i className="fas fa-save mr-1" /> Simpan Supervisi</>}
            </button>
          )}
        </div>

        {errorMessage && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {errorMessage}
          </div>
        )}
      </div>

      {loading ? (
        <div className="dash-card p-8 text-center text-slate-400">
          <i className="fas fa-circle-notch fa-spin text-2xl" />
        </div>
      ) : !selectedTeacherId ? (
        <div className="dash-card p-8 text-center text-slate-400">
          <i className="fas fa-clipboard-list text-2xl mb-2 block" />
          {isKepalaSekolah ? 'Pilih guru terlebih dahulu untuk mulai supervisi.' : 'Data supervisi belum tersedia.'}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1">
          <div className="dash-card p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-700 font-heading">Data Identitas</h2>
            <div className="overflow-x-auto">
              <table className="table-modern min-w-[760px]">
                <tbody>
                  <tr>
                    <td className="font-semibold w-[220px]">Nama Lengkap</td>
                    <td className="w-[30px]">:</td>
                    <td>{selectedTeacher?.nama || '-'}</td>
                  </tr>
                  <tr>
                    <td className="font-semibold">NIP</td>
                    <td>:</td>
                    <td>{selectedTeacher?.nip || '-'}</td>
                  </tr>
                  <tr>
                    <td className="font-semibold">Mata Pelajaran</td>
                    <td>:</td>
                    <td>{selectedTeacher?.mapel || '-'}</td>
                  </tr>
                  <tr>
                    <td className="font-semibold">Kelas</td>
                    <td>:</td>
                    <td>{selectedTeacher?.kelas || '-'}</td>
                  </tr>
                  <tr>
                    <td className="font-semibold">Penilai</td>
                    <td>:</td>
                    <td>{assessorDisplayName || 'Belum diisi'}</td>
                  </tr>
                  <tr>
                    <td className="font-semibold">Tempat dan Tanggal Supervisi</td>
                    <td>:</td>
                    <td>{formatSupervisiMoment(activeSupervisiPlace, activeSupervisiDate)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">Terakhir diperbarui: {formatDateTime(selectedRecord?.updated_at || '')}</p>
          </div>

          {SUPERVISI_COMPONENTS.map((component) => (
            <div key={component.code} className="dash-card p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-700 font-heading">
                Komponen {component.code}: {component.title}
              </h2>
              <div className="overflow-x-auto">
                <table className="table-modern min-w-[1040px]">
                  <thead>
                    <tr>
                      <th style={{ width: 60 }}>No</th>
                      <th style={{ width: 190 }}>Instrumen Supervisi</th>
                      <th>Indikator Supervisi</th>
                      <th style={{ width: 120 }}>Ceklis</th>
                      <th style={{ width: 160 }}>Skor (1-4)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {component.items.map((item, idx) => {
                      const current = formItems[item.key];
                      return (
                        <tr key={item.key}>
                          <td>{idx + 1}</td>
                          <td className="text-sm text-slate-700 font-semibold">{item.instrument}</td>
                          <td className="text-sm text-slate-700">{item.indicator}</td>
                          <td>
                            {canEdit ? (
                              <label className="inline-flex items-center justify-center w-full">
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
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-700">
                                    <i className="fas fa-check text-xs" />
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-100 text-slate-400">
                                    <i className="fas fa-minus text-xs" />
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
                                className="input-modern text-sm"
                                disabled={!current.checked}
                              >
                                <option value="0">-</option>
                                <option value="1">1</option>
                                <option value="2">2</option>
                                <option value="3">3</option>
                                <option value="4">4</option>
                              </select>
                            ) : (
                              <span className="inline-flex items-center justify-center w-full py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-semibold">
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

          <div className="dash-card p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-700 font-heading">
              Komponen IV: Jumlah Skor
            </h2>
            <div className="overflow-x-auto">
              <table className="table-modern min-w-[700px]">
                <thead>
                  <tr>
                    <th style={{ width: 110 }}>Komponen</th>
                    <th>Rincian</th>
                    <th style={{ width: 170 }}>Skor</th>
                  </tr>
                </thead>
                <tbody>
                  {componentScores.map((component) => (
                    <tr key={`sum-${component.code}`}>
                      <td className="font-semibold">{component.code}</td>
                      <td>{component.indicatorCount} indikator</td>
                      <td>{component.total} / {component.max}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={2} className="font-bold text-slate-800">Total Seluruh Skor Komponen</td>
                    <td className="font-bold text-slate-800">{finalScoreTotal} / {finalScoreMax}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Total skor = jumlah skor komponen I + II + III.
            </p>
          </div>

          <div className="dash-card p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-700 font-heading">Komponen V: Refleksi Supervisi</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">
                  Umpan Balik dari Kepala Sekolah kepada Guru
                </label>
                <textarea
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  className="input-modern min-h-[120px] placeholder:text-slate-400 placeholder:italic"
                  readOnly={!canEdit}
                  placeholder="Silahkan masukkan umpan baliknya"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">
                  Rencana Tindak Lanjut oleh Guru
                </label>
                <textarea
                  value={followUpText}
                  onChange={(e) => setFollowUpText(e.target.value)}
                  className="input-modern min-h-[120px] placeholder:text-slate-400 placeholder:italic"
                  readOnly={!canEdit}
                  placeholder="Silahkan masukkan tindak lanjutnya"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
