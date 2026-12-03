// src/types/index.ts
import type { PublicKepsekMessageItem } from '@/lib/kepsek-message';
import type { ExamIntegritySummary } from '@/lib/exam-security';

export type UserRole = 'Super Admin' | 'Admin' | 'Guru' | 'Kepala Sekolah' | 'Siswa';

export interface User {
  id?: string;
  user_id: string;
  nama: string;
  password?: string;
  role: UserRole;
  kelas: string;
  nip?: string;  // Nomor Induk Pegawai — untuk Guru, otomatis jadi password
  nis?: string;  // Nomor Induk Siswa — untuk Siswa, otomatis jadi password
  session_token?: string;
  is_active: boolean;
}

export interface Exam {
  id?: string;
  exam_id: string;
  subject: string;
  kelas: string;
  start_date: string;
  duration: number;
  pin: string;
  dynamic_pin?: string;
  dynamic_pin_phase?: 'initial' | 'dynamic';
  initial_pin?: string;
  dynamic_pin_expires_at?: string;
  dynamic_pin_slot_minutes?: number;
  status: 'Aktif' | 'Non-Aktif' | 'Completed';
  end_date: string;
  shuffle_config: ShuffleConfig;
  jenis_ujian?: string;
  // Formatted strings for display
  dateStr?: string;
  endDateStr?: string;
}

export interface ShuffleConfig {
  PG: boolean;
  PG_KOMPLEKS: boolean;
  BS: boolean;
  JODOH: boolean;
  Esai: boolean;
}

export type QuestionType = 'PG' | 'PG_KOMPLEKS' | 'BS' | 'JODOH' | 'Esai';

export interface Question {
  id?: string;
  question_id: string;
  exam_id: string;
  type: QuestionType;
  content: string;
  image_url?: string;
  options: string[] | JodohPair[];
  correct_answer: string;
  is_required: boolean;
  point: number;
}

export interface JodohPair {
  q: string;
  a: string;
}

export interface Response {
  id?: string;
  response_id: string;
  user_id: string;
  exam_id: string;
  answers_json: Record<string, unknown>;
  score: number;
  start_time: string;
  submit_time?: string;
  status: 'In Progress' | 'Completed' | 'Curang';
  // Joined fields
  nama?: string;
  kelas?: string;
}

export interface Config {
  app_name: string;
  app_subtitle: string;
  exam_name: string;
  app_sidebar_name: string;
  app_logo: string;
  app_icon: string;
  app_background: string;
  app_favicon: string;
  footer_name: string;
  show_exam_result: string;
  [key: string]: string;
}

export interface SessionUser {
  userID: string;
  username: string;
  role: UserRole;
  token: string;
  kelas?: string;
  nip?: string;
  nis?: string;
  examData?: {
    id: string;
    subject: string;
    duration: number;
    kelas?: string;
    totalQuestions?: number;
    startDate?: string;
    endDate?: string;
    deadlineIso?: string;
    clockOffsetMs?: number;
  } | null;
  viewResultsOnly?: boolean;
  responseId?: string;
  showExamResult?: boolean;
  kepsekMessages?: PublicKepsekMessageItem[];
}

export interface LoginResult {
  success: boolean;
  message?: string;
  token?: string;
  role?: UserRole;
  userID?: string;
  username?: string;
  nip?: string;
  nis?: string;
  examData?: SessionUser['examData'];
  viewResultsOnly?: boolean;
  responseId?: string;
  showExamResult?: boolean;
  kepsekMessages?: PublicKepsekMessageItem[];
}

export interface ExamResult {
  responseId: string;
  studentId: string;
  name: string;
  class: string;
  examId: string;
  answers: string;
  score: number;
  startTime: string;
  submitTime: string;
  status: string;
  integrity?: ExamIntegritySummary;
}
