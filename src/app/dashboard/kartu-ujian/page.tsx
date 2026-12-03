"use client";
// src/app/dashboard/kartu-ujian/page.tsx

import { useEffect, useState, useRef } from "react";
import { SessionUser } from "@/types";
import { compressImageClientSide } from "@/lib/client-image-compressor";
import { resolveActiveJenisUjian, resolveExamShortName } from "@/lib/app-config-utils";
import { formatClassListDisplay, normalizeClassToken, sortClassLabels } from "@/lib/class-utils";
import { createAuthHeaders, isAdminOrSuperRole } from "@/lib/role-access";

interface Student {
  user_id: string;
  nama: string;
  kelas: string;
  nis: string;
  password?: string;
  is_active: boolean;
  role: string;
}

interface KepsekConfig {
  nama_kepsek: string;
  nip_kepsek: string;
  nama_sekolah: string;
  app_logo: string;
  nama_ujian: string;
  tahun_ajaran: string;
}

interface PrintLayout {
  cardWidthCm: number;
  cardHeightCm: number;
  columnGapCm: number;
  rowGapCm: number;
  pageMarginMm: number;
  columns: number;
  rows: number;
}

function computePrintLayout(): PrintLayout {
  const pageMarginMm = 5;
  const columnGapCm = 0.24;
  const rowGapCm = 0.24;
  const cardWidthCm = 6;
  const cardHeightCm = 8;
  const printableWidthCm = 29.7 - (pageMarginMm * 2) / 10;
  const printableHeightCm = 21 - (pageMarginMm * 2) / 10;

  const columns = Math.max(
    1,
    Math.floor((printableWidthCm + columnGapCm) / (cardWidthCm + columnGapCm)),
  );
  const rows = Math.max(
    1,
    Math.floor((printableHeightCm + rowGapCm) / (cardHeightCm + rowGapCm)),
  );

  return {
    cardWidthCm,
    cardHeightCm,
    columnGapCm,
    rowGapCm,
    pageMarginMm,
    columns,
    rows,
  };
}

function buildPrintStyles(layout: PrintLayout): string {
  const printableHeightCm = 21 - (layout.pageMarginMm * 2) / 10;
  return `
    @page { size: A4 landscape; margin: ${layout.pageMarginMm}mm; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      font-family: Arial, sans-serif;
    }
    #kartu-print-book {
      width: 100%;
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    .kartu-print-page {
      width: 100%;
      min-height: ${printableHeightCm.toFixed(2)}cm;
      display: flex;
      justify-content: center;
      align-items: center;
      box-sizing: border-box;
      page-break-after: always;
      break-after: page;
    }
    .kartu-print-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .kartu-print-area {
      display: grid;
      grid-template-columns: repeat(${layout.columns}, ${layout.cardWidthCm}cm);
      grid-template-rows: repeat(${layout.rows}, ${layout.cardHeightCm}cm);
      column-gap: ${layout.columnGapCm}cm;
      row-gap: ${layout.rowGapCm}cm;
      width: max-content;
      max-width: 100%;
      margin: 0 auto;
      padding: 0;
      box-sizing: border-box;
    }
    .kartu-print-area > * {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .kartu-print-area .kartu-card {
      box-sizing: border-box !important;
      width: ${layout.cardWidthCm}cm !important;
      height: ${layout.cardHeightCm}cm !important;
      margin: 0 !important;
      transform: none !important;
    }
  `;
}

export default function KartuUjianPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKelas, setFilterKelas] = useState("");
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [ttdUrl, setTtdUrl] = useState(""); // URL barcode/ttd digital
  const [uploadingTtd, setUploadingTtd] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [savedConfig, setSavedConfig] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [printing, setPrinting] = useState(false);
  const ttdFileRef = useRef<HTMLInputElement>(null);
  const [config, setConfig] = useState<KepsekConfig>({
    nama_kepsek: "",
    nip_kepsek: "",
    nama_sekolah: "SMA NEGERI 1 SUMBERASIH",
    app_logo: "/logosekolah.png",
    nama_ujian: "UJIAN",
    tahun_ajaran:
      new Date().getFullYear() + "/" + (new Date().getFullYear() + 1),
  });

  useEffect(() => {
    const raw = sessionStorage.getItem("ujianSession");
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    if (!isAdminOrSuperRole(s.role)) return;
    const savedTtdLocal = localStorage.getItem("kartu_ttd_url") || "";

    async function loadInitialData() {
      try {
        const usersRes = await fetch("/api/users", {
          headers: createAuthHeaders(s),
        });
        const users = await usersRes.json();
        const cfgRes = await fetch("/api/config", { cache: "no-store" });
        const cfg = await cfgRes.json();
        const activeJenisUjian = resolveActiveJenisUjian(cfg);

        const siswa = (Array.isArray(users) ? users : [])
          .filter((u: Student) => u.role === "Siswa" && u.is_active)
          .sort((a: Student, b: Student) => {
            const kA = normalizeClassToken(a.kelas);
            const kB = normalizeClassToken(b.kelas);
            if (kA !== kB) {
              return sortClassLabels([kA, kB])[0] === kA ? -1 : 1;
            }
            return String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
          });
        setStudents(siswa);
        setListKelas(formatClassListDisplay(cfg.listKelas || []));
        if (savedTtdLocal && !cfg.config?.kartu_ttd_url) {
          setTtdUrl(savedTtdLocal);
        }
        if (cfg.config) {
          const savedTtdServer = String(cfg.config.kartu_ttd_url || "");
          const activeTtd = savedTtdServer || savedTtdLocal;
          if (activeTtd) {
            setTtdUrl(activeTtd);
            localStorage.setItem("kartu_ttd_url", activeTtd);
          }

          setConfig((c) => ({
            ...c,
            nama_sekolah: cfg.config.app_name || c.nama_sekolah,
            app_logo: cfg.config.app_logo || c.app_logo,
            nama_kepsek: cfg.config.nama_kepsek || c.nama_kepsek,
            nip_kepsek: cfg.config.nip_kepsek || c.nip_kepsek,
            nama_ujian: resolveExamShortName(cfg.config.nama_ujian, activeJenisUjian),
            tahun_ajaran: cfg.config.tahun_ajaran || c.tahun_ajaran,
          }));
        } else {
          setConfig((c) => ({
            ...c,
            nama_ujian: resolveExamShortName('', activeJenisUjian),
          }));
        }
      } finally {
        setLoading(false);
      }
    }

    void loadInitialData();
  }, []);

  async function handleSaveConfig() {
    if (!session) return;
    setSavingConfig(true);
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminID: session.userID,
          token: session.token,
          updates: {
            nama_kepsek: config.nama_kepsek,
            nip_kepsek: config.nip_kepsek,
            nama_ujian: config.nama_ujian,
            tahun_ajaran: config.tahun_ajaran,
            kartu_ttd_url: ttdUrl,
          },
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || "Gagal menyimpan pengaturan.");
        return;
      }

      if (ttdUrl) {
        localStorage.setItem("kartu_ttd_url", ttdUrl);
      } else {
        localStorage.removeItem("kartu_ttd_url");
      }
      setSavedConfig(true);
      setTimeout(() => setSavedConfig(false), 2500);
    } catch {
      alert("Terjadi kesalahan saat menyimpan pengaturan.");
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleUploadTtd(e: React.ChangeEvent<HTMLInputElement>) {
    if (!session || !e.target.files?.length) return;
    setUploadingTtd(true);
    const rawFile = e.target.files[0];
    try {
      const file = await compressImageClientSide(rawFile, 'favicon');
      const formData = new FormData();
      formData.append("file", file);
      formData.append("userID", session.userID);
      formData.append("token", session.token);
      const res = await fetch("/api/question-bank/upload-image", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (data.success && data.url) {
        setTtdUrl(data.url);
        localStorage.setItem("kartu_ttd_url", data.url);
      } else {
        alert("Upload gagal: " + data.message);
      }
    } catch {
      alert("Terjadi kesalahan saat upload.");
    }
    setUploadingTtd(false);
    if (ttdFileRef.current) ttdFileRef.current.value = "";
  }

  const filtered = students
    .filter((s) => !filterKelas || normalizeClassToken(s.kelas) === normalizeClassToken(filterKelas))
    .sort((a, b) => {
      if (!filterKelas) {
        const kA = normalizeClassToken(a.kelas);
        const kB = normalizeClassToken(b.kelas);
        if (kA !== kB) {
          return sortClassLabels([kA, kB])[0] === kA ? -1 : 1;
        }
      }
      return String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
    });
  const printLayout = computePrintLayout();
  const cardsPerPage = printLayout.columns * printLayout.rows;

  const now = new Date();
  const BULAN = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ];
  const tglStr = `Probolinggo, ${now.getDate()} ${BULAN[now.getMonth()]} ${now.getFullYear()}`;

  function handlePrint() {
    if (printing || filtered.length === 0) return;
    const source = document.getElementById("kartu-print-area");
    if (!source) {
      alert("Area cetak tidak ditemukan. Muat ulang halaman lalu coba lagi.");
      return;
    }

    const printWindow = window.open("", "_blank", "width=1280,height=900");
    if (!printWindow) {
      alert(
        "Popup diblokir browser. Izinkan popup untuk halaman ini lalu coba cetak ulang.",
      );
      return;
    }

    setPrinting(true);
    let released = false;
    const releasePrinting = () => {
      if (released) return;
      released = true;
      setPrinting(false);
    };

    const cardHtml = Array.from(source.children).map(
      (el) => (el as HTMLElement).outerHTML,
    );
    const pageHtml = [];
    for (let i = 0; i < cardHtml.length; i += cardsPerPage) {
      const cardsInPage = cardHtml.slice(i, i + cardsPerPage).join("");
      pageHtml.push(
        `<section class="kartu-print-page"><div class="kartu-print-area">${cardsInPage}</div></section>`,
      );
    }

    const printHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cetak Kartu Login Siswa</title>
  <style>${buildPrintStyles(printLayout)}</style>
</head>
<body>
  <div id="kartu-print-book">${pageHtml.join("")}</div>
  <script>
    window.onafterprint = function () { window.close(); };
    window.onload = function () {
      setTimeout(function () {
        window.focus();
        window.print();
      }, 250);
    };
  </script>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(printHtml);
    printWindow.document.close();

    const closeWatcher = window.setInterval(() => {
      if (printWindow.closed) {
        window.clearInterval(closeWatcher);
        releasePrinting();
      }
    }, 500);
  }

  if (!isAdminOrSuperRole(session?.role)) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center text-slate-400">
          <i className="fas fa-lock text-5xl mb-3 block" />
          Halaman ini hanya untuk Admin.
        </div>
      </div>
    );
  }

  return (
    <>
      <style>{`
        #kartu-print-area { display: none; }
        @media print {
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="h-full flex flex-col min-h-0 space-y-2.5 fade-in no-print pb-1">
        {/* Header */}
        <div className="flex-shrink-0 flex items-center justify-between flex-wrap gap-2">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-id-card text-blue-500" /> Kartu Login Siswa
            </h1>
            <p className="text-slate-500 text-xs mt-0.5">
              {cardsPerPage} kartu per halaman A4 Landscape ({printLayout.cardWidthCm} x {printLayout.cardHeightCm} cm portrait)
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setShowConfig((v) => !v)}
              className={`flex items-center gap-1.5 h-8 px-3 rounded-lg border font-semibold text-xs transition-all ${
                showConfig
                  ? "border-blue-300 bg-blue-50 text-blue-700"
                  : "border-slate-300 text-slate-600 hover:bg-slate-50"
              }`}
            >
              <i className="fas fa-cog" /> Pengaturan
            </button>
            <button
              onClick={handlePrint}
              disabled={filtered.length === 0 || printing}
              className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700 disabled:opacity-50 transition-all"
            >
              <i
                className={`fas ${printing ? "fa-circle-notch fa-spin" : "fa-print"}`}
              />
              {printing
                ? "Menyiapkan..."
                : `Cetak ${filtered.length} Kartu`}
            </button>
          </div>
        </div>

        {/* Pengaturan */}
        {showConfig && (
          <div className="dash-card p-3.5 space-y-3 flex-shrink-0">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-slate-700 flex items-center gap-1.5 text-xs uppercase tracking-wider">
                <i className="fas fa-cog text-slate-400" /> Pengaturan Kartu Login
              </h3>
              <button
                onClick={() => setShowConfig(false)}
                className="text-xs text-slate-400 hover:text-slate-600"
                title="Tutup"
              >
                <i className="fas fa-times" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {[
                { key: "nama_ujian", label: "Nama Ujian", placeholder: "PSAJ" },
                {
                  key: "tahun_ajaran",
                  label: "Tahun Ajaran",
                  placeholder: "2025/2026",
                },
                {
                  key: "nama_kepsek",
                  label: "Nama Kepala Sekolah",
                  placeholder: "Muhlas Fauzi, S.Pd., M.Pd",
                },
                {
                  key: "nip_kepsek",
                  label: "NIP Kepala Sekolah",
                  placeholder: "197702142010011013",
                },
              ].map((f) => (
                <div key={f.key}>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    {f.label}
                  </label>
                  <input
                    type="text"
                    value={config[f.key as keyof KepsekConfig]}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, [f.key]: e.target.value }))
                    }
                    placeholder={f.placeholder}
                    className="input-modern h-8 py-1 text-xs"
                    style={{ userSelect: "text" } as React.CSSProperties}
                  />
                </div>
              ))}
            </div>

            {/* Upload TTD / Barcode */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
              <div className="flex items-center gap-3 flex-wrap">
                {ttdUrl ? (
                  <div className="flex items-center gap-2.5">
                    <img
                      src={ttdUrl}
                      alt="TTD"
                      className="h-12 object-contain border border-slate-200 rounded-lg p-1 bg-white"
                    />
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs text-green-600 font-semibold flex items-center gap-1">
                        <i className="fas fa-check-circle" /> TTD/Barcode tersimpan
                      </span>
                      <button
                        onClick={() => {
                          setTtdUrl("");
                          localStorage.removeItem("kartu_ttd_url");
                        }}
                        className="text-[11px] text-red-500 hover:underline text-left"
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-dashed cursor-pointer transition-all text-xs font-semibold
                    ${uploadingTtd ? "border-blue-300 bg-blue-50 text-blue-500" : "border-slate-300 text-slate-600 hover:border-blue-400 hover:bg-blue-50"}`}
                  >
                    {uploadingTtd ? (
                      <>
                        <i className="fas fa-circle-notch fa-spin" /> Mengupload...
                      </>
                    ) : (
                      <>
                        <i className="fas fa-signature" /> Upload TTD / Barcode
                      </>
                    )}
                    <input
                      ref={ttdFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleUploadTtd}
                      disabled={uploadingTtd}
                    />
                  </label>
                )}
                <span className="text-[11px] text-slate-400">
                  TTD/barcode tampil otomatis pada kartu saat dicetak.
                </span>
              </div>

              <div className="flex items-center gap-2">
                {savedConfig && (
                  <span className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                    <i className="fas fa-check-circle" />
                    Tersimpan
                  </span>
                )}
                <button
                  onClick={handleSaveConfig}
                  disabled={savingConfig}
                  className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 text-white font-semibold text-xs hover:bg-emerald-700 disabled:opacity-50 transition-all"
                >
                  <i
                    className={`fas ${savingConfig ? "fa-circle-notch fa-spin" : "fa-save"}`}
                  />
                  {savingConfig ? "Menyimpan..." : "Simpan Pengaturan"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Filter Kelas */}
        <div className="dash-card px-3 py-2 flex items-center justify-between gap-2.5 flex-wrap flex-shrink-0">
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">
              Filter Kelas:
            </label>
            <select
              value={filterKelas}
              onChange={(e) => setFilterKelas(e.target.value)}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 w-44"
            >
              <option value="">Semua Kelas ({students.length} siswa)</option>
              {listKelas.map((k) => (
                <option key={k} value={k}>
                  {k} ({students.filter((s) => normalizeClassToken(s.kelas) === normalizeClassToken(k)).length} siswa)
                </option>
              ))}
            </select>
          </div>
          <span className="text-xs text-blue-600 font-semibold">
            <i className="fas fa-info-circle mr-1" />
            {filtered.length} kartu &bull;{" "}
            {Math.ceil(filtered.length / cardsPerPage)} halaman A4 (
            {cardsPerPage}/hal)
          </span>
        </div>

        {/* Preview Grid - seluruh siswa */}
        {loading ? (
          <div className="dash-card p-12 text-center text-slate-400 flex-1 min-h-0 flex items-center justify-center flex-col">
            <i className="fas fa-circle-notch fa-spin text-3xl mb-3 block" />
            Memuat data siswa...
          </div>
        ) : filtered.length === 0 ? (
          <div className="dash-card p-12 text-center text-slate-400 flex-1 min-h-0 flex items-center justify-center flex-col">
            <i className="fas fa-id-card text-5xl mb-3 block opacity-30" />
            <p>Belum ada siswa aktif</p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto p-1">
            <div className="flex justify-center min-w-max">
              <div
                className="w-full mx-auto"
                style={{
                  maxWidth: `calc(${printLayout.cardWidthCm}cm * ${printLayout.columns} + ${printLayout.columnGapCm}cm * ${Math.max(0, printLayout.columns - 1)})`,
                }}
              >
                <div
                  className="grid place-items-stretch"
                  style={{
                    gridTemplateColumns: `repeat(${printLayout.columns}, ${printLayout.cardWidthCm}cm)`,
                    columnGap: `${printLayout.columnGapCm}cm`,
                    rowGap: `${printLayout.rowGapCm}cm`,
                    width: "max-content",
                    margin: "0 auto",
                  }}
                >
                  {filtered.map((s) => (
                    <KartuCard
                      key={s.user_id}
                      student={s}
                      config={config}
                      tglStr={tglStr}
                      ttdUrl={ttdUrl}
                      printLayout={printLayout}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Area Print */}
      <div id="kartu-print-area">
        {filtered.map((s) => (
          <KartuCard
            key={s.user_id}
            student={s}
            config={config}
            tglStr={tglStr}
            ttdUrl={ttdUrl}
            printLayout={printLayout}
          />
        ))}
      </div>
    </>
  );
}

// Komponen kartu ujian
function KartuCard({
  student,
  config,
  tglStr,
  ttdUrl,
  printLayout,
}: {
  student: Student;
  config: KepsekConfig;
  tglStr: string;
  ttdUrl: string;
  printLayout: PrintLayout;
}) {
  const fs = {
    title: "10.6px",
    body: "8.8px",
    small: "7.4px",
    tiny: "6.6px",
  };
  const metrics = {
    headerPadding: "6px 8px",
    bodyPadding: "6px 8px",
    signPadding: "6px 0 0 0",
    footerPadding: "2.5px 8px",
    logoSize: 24,
    signHeight: "50px",
    signMinWidth: "108px",
    signBlockMinHeight: "86px",
    rowPaddingBottom: "3px",
  };
  const studentPassword = String(student.password ?? '').trim() || 'smansasih';
  const studentUserId = String(student.user_id ?? '').trim();
  const studentNama = String(student.nama ?? '').trim();
  const studentKelas = String(student.kelas ?? '').trim();

  const loginRows = [
    ["Nama", studentNama],
    ["Kelas", studentKelas],
    ["User ID", studentUserId],
    ["Password", studentPassword],
  ] as const;

  return (
    <div
      className="kartu-card"
      style={{
        border: "1.5px solid #000000",
        borderRadius: "8px",
        overflow: "hidden",
        background: "#ffffff",
        fontFamily: "Arial, sans-serif",
        boxShadow: "0 1px 4px rgba(0,0,0,0.05)",
        pageBreakInside: "avoid",
        breakInside: "avoid",
        width: `${printLayout.cardWidthCm}cm`,
        height: `${printLayout.cardHeightCm}cm`,
        display: "flex",
        flexDirection: "column",
        color: "#000000",
      }}
    >
      <div
        className="kartu-header"
        style={{
          background: "#ffffff",
          borderBottom: "1.5px solid #000000",
          padding: metrics.headerPadding,
          display: "flex",
          alignItems: "center",
          gap: "7px",
        }}
      >
        <img
          src={config.app_logo}
          alt="Logo"
          style={{
            width: metrics.logoSize,
            height: metrics.logoSize,
            objectFit: "contain",
            flexShrink: 0,
            filter: "grayscale(100%)",
            WebkitFilter: "grayscale(100%)",
          }}
        />
        <div>
          <div
            style={{
              color: "#000000",
              fontWeight: "bold",
              fontSize: fs.title,
              lineHeight: 1.3,
            }}
          >
            KARTU LOGIN {config.nama_ujian.toUpperCase()}
          </div>
          <div
            style={{
              color: "#000000",
              fontSize: fs.small,
              fontWeight: "bold",
              lineHeight: 1.25,
            }}
          >
            {config.nama_sekolah}
          </div>
          <div
            style={{ color: "#333333", fontSize: fs.small, lineHeight: 1.3 }}
          >
            Tahun Ajaran {config.tahun_ajaran}
          </div>
        </div>
      </div>

      <div
        style={{
          padding: metrics.bodyPadding,
          flexGrow: 1,
          display: "grid",
          gridTemplateRows: "auto 1fr auto",
          gap: "5px",
          background: "#ffffff",
        }}
      >
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            tableLayout: "fixed",
          }}
        >
          <tbody>
            {loginRows.map(([label, value]) => (
              <tr key={label}>
                <td
                  style={{
                    fontSize: fs.body,
                    color: "#000000",
                    paddingBottom: metrics.rowPaddingBottom,
                    width: "30%",
                    verticalAlign: "top",
                    fontWeight: "bold",
                  }}
                >
                  {label}
                </td>
                <td
                  style={{
                    fontSize: fs.body,
                    color: "#000000",
                    paddingBottom: metrics.rowPaddingBottom,
                    width: "4%",
                  }}
                >
                  :
                </td>
                <td
                  style={{
                    fontSize:
                      label === "Nama" && String(value).length > 28
                        ? fs.small
                        : fs.body,
                    paddingBottom: metrics.rowPaddingBottom,
                    fontWeight:
                      label === "Nama" || label === "User ID" || label === "Password"
                        ? "bold"
                        : "normal",
                    color: "#000000",
                    fontFamily:
                      label === "User ID" || label === "Password"
                        ? "monospace"
                        : "Arial",
                    wordBreak: "break-word",
                    lineHeight: label === "Nama" ? 1.25 : 1.3,
                  }}
                >
                  {value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div
          style={{
            background: "transparent",
            borderRadius: "4px",
            border: "1px dashed #cbd5e1",
            padding: "3px 5px",
            fontSize: "7px",
            color: "#000000",
            lineHeight: 1.25,
          }}
        >
          <p
            style={{
              margin: 0,
              fontWeight: "bold",
              color: "#000000",
              textTransform: "uppercase",
              letterSpacing: "0.2px",
            }}
          >
            Petunjuk Ujian:
          </p>
          <ul
            style={{
              margin: "2px 0 0 0",
              padding: 0,
              listStyle: "none",
              display: "grid",
              gap: "1px",
            }}
          >
            <li style={{ display: "flex", gap: "4px" }}>
              <span>1.</span>
              <span>
                Akses tautan link:{" "}
                <span
                  style={{
                    color: "#000000",
                    fontWeight: 700,
                  }}
                >
                  ujiansmansasih.online
                </span>
              </span>
            </li>
            <li style={{ display: "flex", gap: "4px" }}>
              <span>2.</span>
              <span>
                Gunakan User ID dan Password yang tertera pada kartu ini
              </span>
            </li>
            <li style={{ display: "flex", gap: "4px" }}>
              <span>3.</span>
              <span>
                Peserta wajib membaca tata cara dan melaksanakan tata tertib selama pelaksanaan ujian
              </span>
            </li>
          </ul>
        </div>

        <div
          style={{
            padding: metrics.signPadding,
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "flex-end",
            minHeight: metrics.signBlockMinHeight,
          }}
        >
          <div style={{ textAlign: "center", flexShrink: 0 }}>
            <div
              style={{
                fontSize: fs.small,
                color: "#000000",
                marginBottom: "2px",
              }}
            >
              {tglStr}
            </div>
            <div
              style={{
                fontSize: fs.small,
                color: "#000000",
                marginBottom: "2px",
              }}
            >
              Kepala Sekolah,
            </div>
            {ttdUrl ? (
              <img
                src={ttdUrl}
                alt="TTD"
                style={{
                  height: metrics.signHeight,
                  objectFit: "contain",
                  display: "block",
                  margin: "0 auto 2px",
                  filter: "grayscale(100%)",
                  WebkitFilter: "grayscale(100%)",
                }}
              />
            ) : (
              <div
                className="kartu-ttd-placeholder"
                style={{
                  height: metrics.signHeight,
                  border: "1px dashed #cbd5e1",
                  borderRadius: "3px",
                  background: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 2px",
                }}
              >
                <span style={{ fontSize: fs.tiny, color: "#64748b" }}>
                  Ttd & Cap
                </span>
              </div>
            )}
            <div
              style={{
                fontSize: fs.body,
                fontWeight: "bold",
                color: "#000000",
                borderTop: "1px solid #000000",
                paddingTop: "1px",
                minWidth: metrics.signMinWidth,
              }}
            >
              {config.nama_kepsek || "Nama Kepala Sekolah"}
            </div>
            {config.nip_kepsek && (
              <div
                style={{
                  fontSize: fs.small,
                  color: "#000000",
                  fontFamily: "monospace",
                }}
              >
                NIP. {config.nip_kepsek}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
