'use client';

import ModalBox from './modal-box';

export type BlueprintModalResult = {
  success: boolean;
  message?: string;
  selectedBankIds?: string[];
  selectedPreview?: Array<{
    bank_id: string;
    type: string;
    point: number;
    content: string;
  }>;
  blueprint?: {
    requestedTotal: number;
    selectedTotal: number;
    requestedByType: Record<string, number>;
    requestedByLevel: Record<string, number>;
    requestedByDifficulty: Record<string, number>;
    selectedByType: Record<string, number>;
    selectedByLevel: Record<string, number>;
    selectedByDifficulty: Record<string, number>;
    unmetByType: Record<string, number>;
    unmetByLevel: Record<string, number>;
    unmetByDifficulty: Record<string, number>;
  };
  poolSize?: number;
};

interface BlueprintModalProps {
  listMapel: string[];
  listKelas: string[];
  blueprintSubject: string;
  setBlueprintSubject: (val: string) => void;
  blueprintKelas: string;
  setBlueprintKelas: (val: string) => void;
  blueprintTotal: string;
  setBlueprintTotal: (val: string) => void;
  blueprintTypePG: string;
  setBlueprintTypePG: (val: string) => void;
  blueprintTypePGK: string;
  setBlueprintTypePGK: (val: string) => void;
  blueprintTypeBS: string;
  setBlueprintTypeBS: (val: string) => void;
  blueprintTypeJodoh: string;
  setBlueprintTypeJodoh: (val: string) => void;
  blueprintTypeEsai: string;
  setBlueprintTypeEsai: (val: string) => void;
  blueprintLevelC1: string;
  setBlueprintLevelC1: (val: string) => void;
  blueprintLevelC2: string;
  setBlueprintLevelC2: (val: string) => void;
  blueprintLevelC3: string;
  setBlueprintLevelC3: (val: string) => void;
  blueprintLevelC4: string;
  setBlueprintLevelC4: (val: string) => void;
  blueprintLevelC5: string;
  setBlueprintLevelC5: (val: string) => void;
  blueprintLevelC6: string;
  setBlueprintLevelC6: (val: string) => void;
  blueprintDiffMudah: string;
  setBlueprintDiffMudah: (val: string) => void;
  blueprintDiffSedang: string;
  setBlueprintDiffSedang: (val: string) => void;
  blueprintDiffSulit: string;
  setBlueprintDiffSulit: (val: string) => void;
  generatingBlueprint: boolean;
  blueprintResult: BlueprintModalResult | null;
  setBlueprintResult: (val: BlueprintModalResult | null) => void;
  blueprintSavedAt: string;
  formatBlueprintSavedAt: (raw: string) => string;
  typeLabels: Record<string, string>;
  stripHtml: (html: string) => string;
  onGenerate: () => void;
  onSaveDraft: () => void;
  onSaveGenerated: () => void;
  onClose: () => void;
}

export default function BlueprintModal({
  listMapel,
  listKelas,
  blueprintSubject,
  setBlueprintSubject,
  blueprintKelas,
  setBlueprintKelas,
  blueprintTotal,
  setBlueprintTotal,
  blueprintTypePG,
  setBlueprintTypePG,
  blueprintTypePGK,
  setBlueprintTypePGK,
  blueprintTypeBS,
  setBlueprintTypeBS,
  blueprintTypeJodoh,
  setBlueprintTypeJodoh,
  blueprintTypeEsai,
  setBlueprintTypeEsai,
  blueprintLevelC1,
  setBlueprintLevelC1,
  blueprintLevelC2,
  setBlueprintLevelC2,
  blueprintLevelC3,
  setBlueprintLevelC3,
  blueprintLevelC4,
  setBlueprintLevelC4,
  blueprintLevelC5,
  setBlueprintLevelC5,
  blueprintLevelC6,
  setBlueprintLevelC6,
  blueprintDiffMudah,
  setBlueprintDiffMudah,
  blueprintDiffSedang,
  setBlueprintDiffSedang,
  blueprintDiffSulit,
  setBlueprintDiffSulit,
  generatingBlueprint,
  blueprintResult,
  setBlueprintResult,
  blueprintSavedAt,
  formatBlueprintSavedAt,
  typeLabels,
  stripHtml,
  onGenerate,
  onSaveDraft,
  onSaveGenerated,
  onClose,
}: BlueprintModalProps) {
  return (
    <ModalBox onClose={onClose} maxWidth="max-w-6xl">
      <div className="p-6 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-sliders-h text-indigo-600" /> Blueprint Ujian
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Komposisi otomatis berdasarkan tipe, level kognitif, dan tingkat kesulitan.
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
            <i className="fas fa-times" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
            <p className="text-[11px] text-slate-500">Mapel</p>
            <select
              value={blueprintSubject}
              onChange={(e) => setBlueprintSubject(e.target.value)}
              className="input-modern text-sm mt-1"
            >
              <option value="">Pilih Mapel</option>
              {listMapel.map((mapel) => (
                <option key={mapel} value={mapel}>
                  {mapel}
                </option>
              ))}
            </select>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
            <p className="text-[11px] text-slate-500">Kelas</p>
            <select
              value={blueprintKelas}
              onChange={(e) => setBlueprintKelas(e.target.value)}
              className="input-modern text-sm mt-1"
            >
              <option value="">Pilih Kelas</option>
              {listKelas.map((kelas) => (
                <option key={kelas} value={kelas}>
                  {kelas}
                </option>
              ))}
            </select>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
            <p className="text-[11px] text-slate-500">Total Target Soal</p>
            <input
              type="number"
              min={1}
              value={blueprintTotal}
              onChange={(e) => setBlueprintTotal(e.target.value)}
              className="input-modern text-sm mt-1"
            />
          </div>
        </div>

        {!blueprintSubject || !blueprintKelas ? (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-700 text-sm">
            Pilih <strong>Mapel</strong> dan <strong>Kelas</strong> pada form blueprint terlebih dahulu.
          </div>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-bold text-slate-700">Komposisi Tipe Soal</p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <label>
                PG
                <input
                  type="number"
                  min={0}
                  value={blueprintTypePG}
                  onChange={(e) => setBlueprintTypePG(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                PG Kompleks
                <input
                  type="number"
                  min={0}
                  value={blueprintTypePGK}
                  onChange={(e) => setBlueprintTypePGK(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                Benar/Salah
                <input
                  type="number"
                  min={0}
                  value={blueprintTypeBS}
                  onChange={(e) => setBlueprintTypeBS(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                Menjodohkan
                <input
                  type="number"
                  min={0}
                  value={blueprintTypeJodoh}
                  onChange={(e) => setBlueprintTypeJodoh(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                Esai
                <input
                  type="number"
                  min={0}
                  value={blueprintTypeEsai}
                  onChange={(e) => setBlueprintTypeEsai(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-bold text-slate-700">Komposisi Level Kognitif</p>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <label>
                C1
                <input
                  type="number"
                  min={0}
                  value={blueprintLevelC1}
                  onChange={(e) => setBlueprintLevelC1(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                C2
                <input
                  type="number"
                  min={0}
                  value={blueprintLevelC2}
                  onChange={(e) => setBlueprintLevelC2(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                C3
                <input
                  type="number"
                  min={0}
                  value={blueprintLevelC3}
                  onChange={(e) => setBlueprintLevelC3(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                C4
                <input
                  type="number"
                  min={0}
                  value={blueprintLevelC4}
                  onChange={(e) => setBlueprintLevelC4(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                C5
                <input
                  type="number"
                  min={0}
                  value={blueprintLevelC5}
                  onChange={(e) => setBlueprintLevelC5(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                C6
                <input
                  type="number"
                  min={0}
                  value={blueprintLevelC6}
                  onChange={(e) => setBlueprintLevelC6(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-bold text-slate-700">Komposisi Kesulitan</p>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <label>
                Mudah
                <input
                  type="number"
                  min={0}
                  value={blueprintDiffMudah}
                  onChange={(e) => setBlueprintDiffMudah(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                Sedang
                <input
                  type="number"
                  min={0}
                  value={blueprintDiffSedang}
                  onChange={(e) => setBlueprintDiffSedang(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
              <label>
                Sulit
                <input
                  type="number"
                  min={0}
                  value={blueprintDiffSulit}
                  onChange={(e) => setBlueprintDiffSulit(e.target.value)}
                  className="input-modern mt-1"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={onGenerate}
            disabled={generatingBlueprint || !blueprintSubject || !blueprintKelas}
            className="btn-primary px-5 py-2.5 rounded-xl disabled:opacity-50 flex items-center gap-2"
          >
            <i className={`fas ${generatingBlueprint ? 'fa-circle-notch fa-spin' : 'fa-magic'}`} />
            {generatingBlueprint ? 'Memproses Blueprint...' : 'Generate Blueprint'}
          </button>
          <button
            onClick={onSaveDraft}
            className="px-4 py-2.5 rounded-xl border border-blue-200 text-blue-700 text-sm hover:bg-blue-50 flex items-center gap-2"
          >
            <i className="fas fa-save" />
            Simpan Draft Blueprint
          </button>
          <button
            onClick={onSaveGenerated}
            disabled={!blueprintResult?.success}
            className="px-4 py-2.5 rounded-xl border border-emerald-200 text-emerald-700 text-sm hover:bg-emerald-50 disabled:opacity-50 flex items-center gap-2"
          >
            <i className="fas fa-check-circle" />
            Simpan Hasil Generate
          </button>
          <button
            onClick={() => setBlueprintResult(null)}
            className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
          >
            Reset Hasil
          </button>
          {blueprintSavedAt && (
            <span className="text-xs text-slate-500">
              Draft tersimpan: {formatBlueprintSavedAt(blueprintSavedAt)}
            </span>
          )}
        </div>

        {blueprintResult && (
          <div
            className={`rounded-xl border p-4 ${
              blueprintResult.success ? 'border-emerald-200 bg-emerald-50/50' : 'border-red-200 bg-red-50'
            }`}
          >
            {!blueprintResult.success ? (
              <p className="text-sm text-red-700">
                {blueprintResult.message || 'Blueprint gagal diproses.'}
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 flex-wrap text-sm">
                  <span className="font-semibold text-slate-700">Terpilih:</span>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-bold">
                    {blueprintResult.blueprint?.selectedTotal || 0}/
                    {blueprintResult.blueprint?.requestedTotal || 0}
                  </span>
                  <span className="text-slate-500">Pool tersedia: {blueprintResult.poolSize || 0}</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <p className="font-bold text-slate-600 mb-1">Terpilih per Tipe</p>
                    {Object.entries(blueprintResult.blueprint?.selectedByType || {}).length === 0 ? (
                      <p className="text-slate-400">-</p>
                    ) : (
                      Object.entries(blueprintResult.blueprint?.selectedByType || {}).map(
                        ([key, value]) => (
                          <p key={key} className="text-slate-600">
                            {typeLabels[key] || key}: <strong>{value}</strong>
                          </p>
                        )
                      )
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <p className="font-bold text-slate-600 mb-1">Terpilih per Level</p>
                    {Object.entries(blueprintResult.blueprint?.selectedByLevel || {}).length === 0 ? (
                      <p className="text-slate-400">-</p>
                    ) : (
                      Object.entries(blueprintResult.blueprint?.selectedByLevel || {}).map(
                        ([key, value]) => (
                          <p key={key} className="text-slate-600">
                            {key === '-' ? 'Belum ditag' : key}: <strong>{value}</strong>
                          </p>
                        )
                      )
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <p className="font-bold text-slate-600 mb-1">Terpilih per Kesulitan</p>
                    {Object.entries(blueprintResult.blueprint?.selectedByDifficulty || {}).length === 0 ? (
                      <p className="text-slate-400">-</p>
                    ) : (
                      Object.entries(blueprintResult.blueprint?.selectedByDifficulty || {}).map(
                        ([key, value]) => (
                          <p key={key} className="text-slate-600">
                            {key === '-' ? 'Belum ditag' : key}: <strong>{value}</strong>
                          </p>
                        )
                      )
                    )}
                  </div>
                </div>

                <div className="text-xs text-amber-700">
                  {Object.keys(blueprintResult.blueprint?.unmetByType || {}).length > 0 && (
                    <p>
                      Kekurangan Tipe:{' '}
                      {Object.entries(blueprintResult.blueprint?.unmetByType || {})
                        .map(([k, v]) => `${typeLabels[k] || k} (${v})`)
                        .join(', ')}
                    </p>
                  )}
                  {Object.keys(blueprintResult.blueprint?.unmetByLevel || {}).length > 0 && (
                    <p>
                      Kekurangan Level:{' '}
                      {Object.entries(blueprintResult.blueprint?.unmetByLevel || {})
                        .map(([k, v]) => `${k} (${v})`)
                        .join(', ')}
                    </p>
                  )}
                  {Object.keys(blueprintResult.blueprint?.unmetByDifficulty || {}).length > 0 && (
                    <p>
                      Kekurangan Kesulitan:{' '}
                      {Object.entries(blueprintResult.blueprint?.unmetByDifficulty || {})
                        .map(([k, v]) => `${k} (${v})`)
                        .join(', ')}
                    </p>
                  )}
                </div>

                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 sticky top-0">
                      <tr className="text-left text-slate-600">
                        <th className="px-3 py-2">No</th>
                        <th className="px-3 py-2">Tipe</th>
                        <th className="px-3 py-2">Poin</th>
                        <th className="px-3 py-2">Cuplikan Soal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(blueprintResult.selectedPreview || []).map((item, idx) => (
                        <tr key={item.bank_id} className="border-t border-slate-100 text-slate-700">
                          <td className="px-3 py-2">{idx + 1}</td>
                          <td className="px-3 py-2">{typeLabels[item.type] || item.type}</td>
                          <td className="px-3 py-2">{item.point}</td>
                          <td className="px-3 py-2">
                            {stripHtml(item.content).slice(0, 120)}
                            {stripHtml(item.content).length > 120 ? '...' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ModalBox>
  );
}
