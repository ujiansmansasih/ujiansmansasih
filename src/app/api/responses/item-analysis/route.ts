// src/app/api/responses/item-analysis/route.ts
// Endpoint Analisis Butir Soal & Psikometri Ujian

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { Question } from '@/types';
import { computeItemAnalysis, StudentExamResponse } from '@/lib/item-analysis';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const examID = searchParams.get('examID');
    const userID = searchParams.get('userID');
    const token = searchParams.get('token');
    const classFilter = searchParams.get('classFilter') || '';

    if (!examID || !userID || !token) {
      return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });
    if (!user) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    }

    // Ambil info ujian
    const { data: exam, error: examErr } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, kelas, duration, status, start_date')
      .eq('exam_id', examID)
      .maybeSingle();

    if (examErr || !exam) {
      return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', exam.subject, exam.kelas)) {
      return NextResponse.json({ error: 'Akses ditolak. Ujian di luar mapel/kelas tugas Anda.' }, { status: 403 });
    }

    // Ambil soal ujian
    const { data: questions, error: qErr } = await supabaseAdmin
      .from('questions')
      .select('*')
      .eq('exam_id', examID)
      .order('created_at', { ascending: true });

    if (qErr || !questions || questions.length === 0) {
      return NextResponse.json({ error: 'Soal ujian belum tersedia.' }, { status: 404 });
    }

    // Ambil response siswa yang sudah mengumpulkan / selesai / curang (abaikan sesi In Progress)
    const { data: rawResponses, error: respErr } = await supabaseAdmin
      .from('responses')
      .select('response_id, user_id, score, answers_json, status')
      .eq('exam_id', examID);

    if (respErr) {
      return NextResponse.json({ error: 'Gagal memuat respon siswa.' }, { status: 500 });
    }

    const responses = (rawResponses || []).filter(
      (r) => String(r.status || '').trim().toLowerCase() !== 'in progress'
    );

    // Ambil data users untuk nama & kelas secara bertahap (maks 200 per batch)
    const userIds = Array.from(new Set(responses.map(r => String(r.user_id || '').trim()).filter(Boolean)));
    const userMap = new Map<string, { nama: string; kelas: string }>();

    if (userIds.length > 0) {
      const CHUNK_SIZE = 200;
      const chunks: string[][] = [];
      for (let i = 0; i < userIds.length; i += CHUNK_SIZE) {
        chunks.push(userIds.slice(i, i + CHUNK_SIZE));
      }
      const userResults = await Promise.all(
        chunks.map((chunk) =>
          supabaseAdmin
            .from('users')
            .select('user_id, nama, kelas')
            .in('user_id', chunk)
        )
      );
      for (const res of userResults) {
        for (const u of res.data || []) {
          userMap.set(u.user_id, { nama: u.nama, kelas: u.kelas });
        }
      }
    }

    // Format respon siswa
    let studentResponses: StudentExamResponse[] = responses
      .map(r => {
        const u = userMap.get(r.user_id) || { nama: r.user_id, kelas: '-' };
        let answersObj: Record<string, unknown> = {};
        try {
          if (typeof r.answers_json === 'object' && r.answers_json !== null) {
            answersObj = r.answers_json as Record<string, unknown>;
          } else if (typeof r.answers_json === 'string') {
            answersObj = JSON.parse(r.answers_json);
          }
        } catch {
          answersObj = {};
        }

        return {
          responseId: r.response_id,
          userId: r.user_id,
          nama: u.nama,
          kelas: u.kelas,
          score: Number(r.score || 0),
          answers: answersObj,
        };
      });

    // Filter per kelas jika dipilih
    if (classFilter) {
      studentResponses = studentResponses.filter(r => r.kelas.trim().toLowerCase() === classFilter.trim().toLowerCase());
    }

    // Hitung psikometri & analisis butir soal
    const analysis = computeItemAnalysis(questions as Question[], studentResponses);

    return NextResponse.json({
      exam: {
        id: exam.exam_id,
        subject: exam.subject,
        kelas: exam.kelas,
        duration: exam.duration,
      },
      classFilter,
      analysis,
    });
  } catch (err) {
    return NextResponse.json({ error: 'Terjadi kesalahan sistem: ' + String(err) }, { status: 500 });
  }
}
