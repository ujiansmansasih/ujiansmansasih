// src/lib/supabase-pagination.ts
// Helper paginasi PostgREST (>1.000 baris) dan deteksi fallback RPC agar aman pada skala 300+ user.

export type SupabasePageResult<T> = {
  data: T[] | null;
  error: unknown;
};

/**
 * Mengambil seluruh baris melewati batas default PostgREST (1.000 baris/query).
 * Jika halaman pertama < pageSize, hanya menjalankan tepat 1 query (zero overhead).
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<SupabasePageResult<T>>,
  pageSize = 1000,
  maxPages = 50
): Promise<{ data: T[]; error: unknown }> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const safeMaxPages = Math.max(1, Math.floor(maxPages));
  const collected: T[] = [];

  for (let page = 0; page < safeMaxPages; page++) {
    const from = page * safePageSize;
    const to = from + safePageSize - 1;
    const { data, error } = await fetchPage(from, to);

    if (error) {
      return { data: collected, error };
    }

    const batch = Array.isArray(data) ? data : [];
    collected.push(...batch);

    if (batch.length < safePageSize) {
      break;
    }
  }

  return { data: collected, error: null };
}

/**
 * Memeriksa apakah error Supabase berasal dari fungsi RPC yang belum dipasang di database
 * sehingga pemanggil dapat melakukan fallback mulus ke query PostgREST reguler.
 */
export function isMissingRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = String(rec.code || '').toUpperCase();
  if (code === 'PGRST202' || code === '42883') return true;
  const combined = `${String(rec.message || '')} ${String(rec.details || '')} ${String(rec.hint || '')}`.toLowerCase();
  return (
    combined.includes('could not find the function') ||
    combined.includes('does not exist') ||
    combined.includes('schema cache')
  );
}
