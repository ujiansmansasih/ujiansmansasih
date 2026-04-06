-- Tambah role "Kepala Sekolah" dan akun default Kepala Sekolah.

-- Pastikan kolom NIP/NIS tersedia (dipakai untuk auto-password pada role tertentu).
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS nip TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS nis TEXT DEFAULT '';

-- Ganti CHECK constraint role agar mencakup "Kepala Sekolah".
DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'users'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('Admin', 'Guru', 'Kepala Sekolah', 'Siswa'));

-- Akun default Kepala Sekolah
-- Login:
-- user_id : KEPSEK001
-- password: 197702142010011013
INSERT INTO public.users (user_id, nama, password, role, kelas, nip, nis, is_active)
VALUES (
  'kepsek',
  'Muhlas Fauzi, S.Pd., M.Pd',
  '197702142010011013',
  'Kepala Sekolah',
  '-',
  '197702142010011013',
  '',
  TRUE
)
ON CONFLICT (user_id) DO UPDATE SET
  nama = EXCLUDED.nama,
  password = EXCLUDED.password,
  role = EXCLUDED.role,
  kelas = EXCLUDED.kelas,
  nip = EXCLUDED.nip,
  nis = EXCLUDED.nis,
  is_active = EXCLUDED.is_active;
