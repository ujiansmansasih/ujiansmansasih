-- Normalisasi data kelas pada kisi_kisi menjadi jenjang (X, XI, XII).
-- Contoh: "XII-A", "XII B", "Kelas XII-A" -> "XII"

UPDATE kisi_kisi AS kk
SET kelas = mapped.kelas_jenjang
FROM (
  SELECT
    src.id,
    CASE
      WHEN src.kelas_norm LIKE 'XII%' THEN 'XII'
      WHEN src.kelas_norm LIKE 'XI%' THEN 'XI'
      WHEN src.kelas_norm LIKE 'X%' THEN 'X'
      ELSE NULL
    END AS kelas_jenjang
  FROM (
    SELECT
      id,
      regexp_replace(upper(trim(kelas)), '^KELAS[[:space:]]+', '') AS kelas_norm
    FROM kisi_kisi
  ) AS src
) AS mapped
WHERE kk.id = mapped.id
  AND mapped.kelas_jenjang IS NOT NULL
  AND kk.kelas IS DISTINCT FROM mapped.kelas_jenjang;

