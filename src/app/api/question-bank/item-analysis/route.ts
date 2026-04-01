import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { supabaseAdmin } from '@/lib/supabase';
import { canGuruAccessScope } from '@/lib/guru-scope';

type QuestionRow = {
  question_id: string;
  type: string;
  content: string;
  options: unknown;
  correct_answer: string;
  point: number;
};

type ResponseRow = {
  user_id: string;
  status: string;
  score: number | null;
  answers_json: Record<string, unknown> | null;
};

async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
}

function stripHtml(raw: unknown): string {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeAnswerObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

function toStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((item) => String(item || ''));
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item || ''));
    } catch {
      return raw.split(',').map((item) => item.trim()).filter(Boolean);
    }
  }
  return [];
}

function resolveOptionByLetter(options: string[], token: string): string {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const idx = letters.indexOf(String(token || '').trim().toUpperCase());
  if (idx >= 0 && options[idx]) return stripHtml(options[idx]);
  return stripHtml(token);
}

function getQuestionOptions(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((item) => String(item || ''));
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item || ''));
    } catch {
      return [];
    }
  }
  return [];
}

function isAnswerFilled(answer: unknown): boolean {
  if (answer === undefined || answer === null) return false;
  if (typeof answer === 'string') return answer.trim().length > 0;
  if (Array.isArray(answer)) return answer.length > 0;
  if (typeof answer === 'object') return Object.keys(answer as Record<string, unknown>).length > 0;
  return true;
}

function isCorrect(question: QuestionRow, rawAnswer: unknown): boolean {
  const type = String(question.type || '');
  const options = getQuestionOptions(question.options);
  const correctRaw = String(question.correct_answer || '');

  if (type === 'PG') {
    const userNorm = stripHtml(rawAnswer);
    const keyNorm = stripHtml(correctRaw);
    const byLetter = resolveOptionByLetter(options, correctRaw);
    if (byLetter) return userNorm === byLetter;
    return userNorm === keyNorm;
  }

  if (type === 'PG_KOMPLEKS') {
    const keyTokens = toStringArray(correctRaw);
    const userTokens = toStringArray(rawAnswer);
    if (keyTokens.length === 0 || userTokens.length === 0) return false;

    const keyValues = Array.from(new Set(keyTokens.map((token) => resolveOptionByLetter(options, token)).filter(Boolean)));
    const userValues = Array.from(new Set(userTokens.map((token) => resolveOptionByLetter(options, token)).filter(Boolean)));
    if (keyValues.length === 0 || userValues.length === 0) return false;
    return keyValues.length === userValues.length && keyValues.every((value) => userValues.includes(value));
  }

  if (type === 'BS') {
    let keyObj: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(correctRaw);
      if (parsed && typeof parsed === 'object') keyObj = parsed as Record<string, unknown>;
    } catch {
      return stripHtml(rawAnswer) === stripHtml(correctRaw);
    }
    const userObj = normalizeAnswerObject(rawAnswer);
    const keyKeys = Object.keys(keyObj);
    if (keyKeys.length === 0) return false;
    return keyKeys.every((idx) => stripHtml(userObj[idx]) === stripHtml(keyObj[idx]));
  }

  if (type === 'JODOH') {
    const pairs = Array.isArray(question.options) ? question.options as Array<{ q?: string; a?: string }> : [];
    const userObj = normalizeAnswerObject(rawAnswer);
    if (pairs.length === 0) return false;
    return pairs.every((pair) => stripHtml(userObj[String(pair.q || '')]) === stripHtml(pair.a));
  }

  if (type === 'Esai') {
    if (!correctRaw.trim()) return false;
    return stripHtml(rawAnswer) === stripHtml(correctRaw);
  }

  return false;
}

function classifyDifficulty(pValue: number): 'mudah' | 'sedang' | 'sulit' {
  if (pValue >= 0.7) return 'mudah';
  if (pValue <= 0.3) return 'sulit';
  return 'sedang';
}

function percent(count: number, total: number): number {
  if (!total) return 0;
  return Number(((count / total) * 100).toFixed(2));
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const userID = String(params.get('userID') || '').trim();
    const token = String(params.get('token') || '').trim();
    const examId = String(params.get('examId') || '').trim();

    if (!userID || !token || !examId) {
      return NextResponse.json({ success: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    const { data: exam } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas')
      .eq('exam_id', examId)
      .maybeSingle();
    if (!exam) {
      return NextResponse.json({ success: false, message: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', String(exam.subject || ''), String(exam.kelas || ''))) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Ujian di luar assignment Anda.' }, { status: 403 });
    }

    const { data: questions, error: qError } = await supabaseAdmin
      .from('questions')
      .select('question_id, type, content, options, correct_answer, point')
      .eq('exam_id', examId)
      .order('created_at', { ascending: true });
    if (qError) {
      return NextResponse.json({ success: false, message: `Gagal memuat soal ujian: ${qError.message}` }, { status: 500 });
    }

    const { data: responses, error: rError } = await supabaseAdmin
      .from('responses')
      .select('user_id, status, score, answers_json')
      .eq('exam_id', examId)
      .in('status', ['Completed', 'Curang']);
    if (rError) {
      return NextResponse.json({ success: false, message: `Gagal memuat jawaban siswa: ${rError.message}` }, { status: 500 });
    }

    const qList = (Array.isArray(questions) ? questions : []) as QuestionRow[];
    const rList = (Array.isArray(responses) ? responses : []) as ResponseRow[];
    if (qList.length === 0) {
      return NextResponse.json({ success: false, message: 'Belum ada soal pada ujian ini.' }, { status: 404 });
    }

    const sortedByScore = [...rList].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
    const groupSize = Math.max(1, Math.floor(sortedByScore.length * 0.27));
    const upperGroup = sortedByScore.slice(0, groupSize);
    const lowerGroup = sortedByScore.slice(Math.max(0, sortedByScore.length - groupSize));

    const items = qList.map((q, index) => {
      const attempts = rList.filter((r) => isAnswerFilled(normalizeAnswerObject(r.answers_json)[q.question_id]));
      const correctCount = attempts.filter((r) => {
        const answer = normalizeAnswerObject(r.answers_json)[q.question_id];
        return isCorrect(q, answer);
      }).length;

      const pValue = attempts.length > 0 ? Number((correctCount / attempts.length).toFixed(4)) : 0;
      const difficultyLabel = classifyDifficulty(pValue);

      const upperCorrect = upperGroup.filter((r) => {
        const answer = normalizeAnswerObject(r.answers_json)[q.question_id];
        return isCorrect(q, answer);
      }).length;
      const lowerCorrect = lowerGroup.filter((r) => {
        const answer = normalizeAnswerObject(r.answers_json)[q.question_id];
        return isCorrect(q, answer);
      }).length;
      const pUpper = upperGroup.length ? upperCorrect / upperGroup.length : 0;
      const pLower = lowerGroup.length ? lowerCorrect / lowerGroup.length : 0;
      const discriminationIndex = Number((pUpper - pLower).toFixed(4));

      let optionStats: Array<{
        option: string;
        selectedCount: number;
        selectedPct: number;
        isCorrect: boolean;
      }> = [];

      if (q.type === 'PG' || q.type === 'PG_KOMPLEKS') {
        const options = getQuestionOptions(q.options);
        const correctTokens = q.type === 'PG' ? [q.correct_answer] : toStringArray(q.correct_answer);
        const correctValues = new Set(correctTokens.map((token) => resolveOptionByLetter(options, token)));

        optionStats = options.map((optionText) => {
          const optionNorm = stripHtml(optionText);
          const selectedCount = attempts.filter((r) => {
            const answer = normalizeAnswerObject(r.answers_json)[q.question_id];
            if (q.type === 'PG') return stripHtml(answer) === optionNorm;
            const tokens = toStringArray(answer);
            const values = tokens.map((token) => resolveOptionByLetter(options, token));
            return values.includes(optionNorm);
          }).length;
          return {
            option: optionText,
            selectedCount,
            selectedPct: percent(selectedCount, attempts.length),
            isCorrect: correctValues.has(optionNorm),
          };
        });
      }

      return {
        no: index + 1,
        question_id: q.question_id,
        type: q.type,
        point: Number(q.point || 0),
        content: q.content,
        answeredCount: attempts.length,
        correctCount,
        incorrectCount: Math.max(0, attempts.length - correctCount),
        pValue,
        difficultyLabel,
        discriminationIndex,
        optionStats,
      };
    });

    return NextResponse.json({
      success: true,
      exam: {
        exam_id: examId,
        subject: String(exam.subject || ''),
        kelas: String(exam.kelas || ''),
      },
      participants: {
        total: rList.length,
        upperGroup: upperGroup.length,
        lowerGroup: lowerGroup.length,
      },
      summary: {
        avgPValue: Number((items.reduce((sum, item) => sum + item.pValue, 0) / Math.max(1, items.length)).toFixed(4)),
        avgDiscrimination: Number((items.reduce((sum, item) => sum + item.discriminationIndex, 0) / Math.max(1, items.length)).toFixed(4)),
      },
      items,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}

