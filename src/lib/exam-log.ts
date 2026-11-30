// src/lib/exam-log.ts
// Format log terstruktur untuk event ujian.

export type ExamLogEventType =
  | 'EXAM_START'
  | 'EXAM_SUBMIT'
  | 'ANSWER_SYNC'
  | 'VIOLATION_TAB_SWITCH'
  | 'VIOLATION_OTHER'
  | 'MONITOR_FORCE_SUBMIT'
  | 'MONITOR_COMPLETE'
  | 'MONITOR_RESET'
  | 'SYSTEM_OTHER';

export interface ExamLogPayload {
  v: 1;
  eventType: ExamLogEventType;
  source?: string;
  message?: string;
  meta?: Record<string, unknown>;
  at: string;
}

const EXAM_LOG_PREFIX = 'EXAM_LOG|';

export function encodeExamLog(payload: Omit<ExamLogPayload, 'v' | 'at'> & { at?: string }): string {
  const full: ExamLogPayload = {
    v: 1,
    at: payload.at || new Date().toISOString(),
    eventType: payload.eventType,
    source: payload.source || '',
    message: payload.message || '',
    meta: payload.meta || {},
  };
  return `${EXAM_LOG_PREFIX}${JSON.stringify(full)}`;
}

export function parseExamLog(raw: unknown): ExamLogPayload | null {
  if (typeof raw !== 'string' || !raw.startsWith(EXAM_LOG_PREFIX)) return null;
  try {
    const parsed = JSON.parse(raw.slice(EXAM_LOG_PREFIX.length)) as Partial<ExamLogPayload>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== 1) return null;
    if (!parsed.eventType) return null;
    if (!parsed.at) return null;
    return parsed as ExamLogPayload;
  } catch {
    return null;
  }
}

export function isViolationEvent(payload: ExamLogPayload | null): boolean {
  if (!payload) return false;
  return String(payload.eventType).startsWith('VIOLATION_');
}
