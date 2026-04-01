export type QuestionWorkflowStatus = 'draft' | 'review' | 'approved' | 'used';

export const WORKFLOW_STATUS_LIST: QuestionWorkflowStatus[] = ['draft', 'review', 'approved', 'used'];
const WORKFLOW_TAG_PREFIX = '__wf:';

function uniq(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

export function normalizeTagList(raw: unknown): string[] {
  if (Array.isArray(raw)) return uniq(raw.map((value) => String(value || '')));
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed.map((value) => String(value || '')));
    } catch {
      // fallback split by comma
    }
    return uniq(text.split(','));
  }
  return [];
}

export function normalizeWorkflowStatus(
  raw: unknown,
  fallback: QuestionWorkflowStatus = 'draft'
): QuestionWorkflowStatus {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'draft' || value === 'review' || value === 'approved' || value === 'used') {
    return value;
  }
  return fallback;
}

export function getWorkflowStatusTag(status: QuestionWorkflowStatus): string {
  return `${WORKFLOW_TAG_PREFIX}${status}`;
}

export function removeWorkflowMetaTags(tags: string[]): string[] {
  return tags.filter((tag) => !tag.toLowerCase().startsWith(WORKFLOW_TAG_PREFIX));
}

export function extractWorkflowStatusFromTags(
  rawTags: unknown,
  fallback: QuestionWorkflowStatus = 'draft'
): QuestionWorkflowStatus {
  const tags = normalizeTagList(rawTags);
  const token = tags.find((tag) => tag.toLowerCase().startsWith(WORKFLOW_TAG_PREFIX));
  if (!token) return fallback;
  const value = token.slice(WORKFLOW_TAG_PREFIX.length);
  return normalizeWorkflowStatus(value, fallback);
}

export function buildWorkflowTags(
  rawTags: unknown,
  status: QuestionWorkflowStatus
): string[] {
  const userTags = removeWorkflowMetaTags(normalizeTagList(rawTags));
  return [...userTags, getWorkflowStatusTag(status)];
}

type QuestionLevelTag = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | '-';
type QuestionDifficultyTag = 'mudah' | 'sedang' | 'sulit' | '-';

export function detectQuestionLevel(rawTags: unknown): QuestionLevelTag {
  const tags = normalizeTagList(rawTags).map((tag) => tag.toUpperCase());
  for (const level of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as const) {
    if (tags.includes(level)) return level;
  }
  return '-';
}

export function detectQuestionDifficulty(rawTags: unknown): QuestionDifficultyTag {
  const text = normalizeTagList(rawTags).join(' ').toLowerCase();
  if (!text) return '-';
  if (/\b(sulit|hard|sukar|h)\b/.test(text)) return 'sulit';
  if (/\b(sedang|medium|med|m)\b/.test(text)) return 'sedang';
  if (/\b(mudah|easy|e)\b/.test(text)) return 'mudah';
  return '-';
}

