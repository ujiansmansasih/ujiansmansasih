export const APP_TIME_ZONE = 'Asia/Jakarta';

type DateInput = string | Date | null | undefined;

function toValidDate(input: DateInput): Date | null {
  if (!input) return null;
  const date = input instanceof Date ? input : new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTimeWib(
  input: DateInput,
  options?: { useDotTimeSeparator?: boolean; withSeconds?: boolean }
): string {
  const date = toValidDate(input);
  if (!date) return '-';

  const withSeconds = options?.withSeconds !== false;
  const formatted = date.toLocaleString('id-ID', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: withSeconds ? '2-digit' : undefined,
    hour12: false,
  });

  return options?.useDotTimeSeparator ? formatted.replace(/:/g, '.') : formatted;
}

export function getWibDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const y = parts.find((p) => p.type === 'year')?.value || '0000';
  const m = parts.find((p) => p.type === 'month')?.value || '00';
  const d = parts.find((p) => p.type === 'day')?.value || '00';
  return `${y}-${m}-${d}`;
}
