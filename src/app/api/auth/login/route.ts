// src/app/api/auth/login/route.ts
import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { v4 as uuidv4 } from 'uuid';
import { DYNAMIC_PIN_LENGTH, matchesDynamicExamPin, normalizePinToken } from '@/lib/exam-pin';
import { getWibDateKey } from '@/lib/timezone';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import {
  parseKepsekMessagesConfig,
  resolveActiveKepsekMessagesForViewer,
} from '@/lib/kepsek-message';
import {
  findUserByIdForAuth,
  isStaffRole,
  matchesSessionToken,
  mergeStaffSessionToken,
} from '@/lib/auth-session';
import {
  getCachedExamQuestionCount,
  getCachedExamWindow,
  syncExamStatusFromLogin,
} from '@/lib/exam-schedule-cache';
import { getClientIp, isIpAllowed } from '@/lib/ip-check';
import {
  EXAM_BROWSER_HEADER_NAME,
  EXAM_STANDALONE_HEADER_NAME,
  isExamBrowserAllowed,
} from '@/lib/exam-browser';
import { extractNetworkLocation, parseDeviceDetails } from '@/lib/device-telemetry';
import { saveUserDeviceTelemetry } from '@/lib/device-telemetry-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { verifyPassword } from '@/lib/password';
import { formatDeviceLabel, touchUserPresence } from '@/lib/presence';
import {
  formatClassCsvDisplay,
  formatGuruAssignmentDisplay,
  parseClassCsv,
} from '@/lib/class-utils';

// Validasi PIN dinamis 6 karakter untuk siswa.
async function validateExamPIN(pin: string, userKelas: string) {
  const normalizedPin = normalizePinToken(pin);
  if (normalizedPin.length !== DYNAMIC_PIN_LENGTH) {
    return { valid: false, message: `PIN harus ${DYNAMIC_PIN_LENGTH} karakter (huruf kapital dan angka).` };
  }

  const now = new Date();
  const nowWibDate = getWibDateKey(now);

  const [activeJenisUjian, allExams] = await Promise.all([
    getActiveJenisUjian(),
    getCachedExamWindow(),
  ]);

  if (!allExams || allExams.length === 0) {
    return { valid: false, message: 'PIN salah, Kelas tidak sesuai, atau Ujian tidak aktif.' };
  }

  const exams = allExams.filter((e: { jenis_ujian?: string | null }) => {
    if (!e.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return e.jenis_ujian === activeJenisUjian;
  });

  let upcomingMatchFound = false;
  let expiredMatchFound = false;
  let notTodayWibMatchFound = false;

  const studentClasses = parseClassCsv(userKelas);
  if (studentClasses.length === 0) {
    return { valid: false, message: 'PIN salah, Kelas tidak sesuai, atau Ujian tidak aktif.' };
  }

  for (const exam of exams) {
    const allowedKelas = parseClassCsv(exam.kelas);
    if (!studentClasses.some((cls) => allowedKelas.includes(cls))) continue;

    const pinMatched = matchesDynamicExamPin(normalizedPin, exam.pin, exam.exam_id, now, 1, exam.start_date);
    if (!pinMatched) continue;

    const startDate = new Date(exam.start_date);
    const endDate = new Date(exam.end_date);
    const status = String(exam.status || '').toLowerCase();
    const examWibDate = getWibDateKey(startDate);

    if (examWibDate !== nowWibDate) {
      notTodayWibMatchFound = true;
      continue;
    }

    if (status === 'completed') {
      return {
        valid: true,
        data: {
          id: exam.exam_id,
          subject: exam.subject,
          duration: exam.duration,
          kelas: formatClassCsvDisplay(exam.kelas, ', ') || exam.kelas,
          startDate: exam.start_date,
          endDate: exam.end_date,
          serverNowIso: now.toISOString(),
        },
        viewResultsOnly: true,
      };
    }

    if (now < startDate) {
      upcomingMatchFound = true;
      continue;
    }

    if (now > endDate) {
      expiredMatchFound = true;
      if (status === 'aktif') {
        await syncExamStatusFromLogin(exam.exam_id, 'Non-Aktif');
      }
      continue;
    }

    if (status !== 'aktif') {
      await syncExamStatusFromLogin(exam.exam_id, 'Aktif');
    }

    return {
      valid: true,
      data: {
        id: exam.exam_id,
        subject: exam.subject,
        duration: exam.duration,
        kelas: formatClassCsvDisplay(exam.kelas, ', ') || exam.kelas,
        startDate: exam.start_date,
        endDate: exam.end_date,
        serverNowIso: now.toISOString(),
      },
    };
  }

  if (upcomingMatchFound) {
    return { valid: false, message: 'Ujian belum dimulai. Harap tunggu jadwal mulai.' };
  }
  if (expiredMatchFound) {
    return { valid: false, message: 'Waktu ujian telah berakhir.' };
  }
  if (notTodayWibMatchFound) {
    return { valid: false, message: 'PIN hanya berlaku untuk ujian yang terjadwal hari ini (WIB).' };
  }
  return { valid: false, message: 'PIN salah, Kelas tidak sesuai, atau Ujian tidak aktif.' };
}

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type LoginExamData = {
  id: string;
  subject: string;
  duration: number;
  kelas: string;
  totalQuestions?: number;
  startDate?: string;
  endDate?: string;
  serverNowIso?: string;
};

async function attachQuestionCount(examData: LoginExamData | null | undefined): Promise<LoginExamData | null> {
  const examId = String(examData?.id || '').trim();
  if (!examId || !examData) return null;

  const totalQuestions = await getCachedExamQuestionCount(examId);

  return {
    ...examData,
    totalQuestions,
  };
}

// Simpan token sesi dengan retry + verifikasi atomic select balik.
// Untuk staf (Admin, Super Admin, Kepala Sekolah, Guru), pertahankan hingga 5 token aktif agar multi-tab/multi-perangkat tidak saling menendang.
async function persistSessionToken(
  userID: string,
  token: string,
  options: { allowMultiSession?: boolean; existingToken?: string | null } = {}
): Promise<boolean> {
  const uid = String(userID || '').trim();
  const tkn = String(token || '').trim();
  if (!uid || !tkn) return false;

  const allowMulti = Boolean(options.allowMultiSession);
  let baseExisting = options.existingToken;

  for (let writeAttempt = 1; writeAttempt <= 3; writeAttempt++) {
    const valueToPersist = allowMulti
      ? mergeStaffSessionToken(baseExisting, tkn)
      : tkn;

    const { data, error: writeError } = await supabaseAdmin
      .from('users')
      .update({ session_token: valueToPersist })
      .eq('user_id', uid)
      .select('session_token')
      .maybeSingle();

    const checkRole = allowMulti ? 'Admin' : 'Siswa';
    if (!writeError && matchesSessionToken(data?.session_token, tkn, checkRole)) {
      return true;
    }

    if (!writeError) {
      const { data: checkData } = await supabaseAdmin
        .from('users')
        .select('session_token')
        .eq('user_id', uid)
        .limit(1);

      const currentStored = String(checkData?.[0]?.session_token || '');
      if (matchesSessionToken(currentStored, tkn, checkRole)) {
        return true;
      }
      if (allowMulti) {
        baseExisting = currentStored;
      }
    }

    if (writeAttempt < 3) {
      await delay(150 * Math.pow(2, writeAttempt - 1));
    }
  }

  return false;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const normalizedUserId = String(body?.userId || '').trim();
    const normalizedPassword = String(body?.password || '').trim();
    const pin = body?.pin;
    const isAdminLogin = Boolean(body?.isAdminLogin);

    if (!normalizedUserId || !normalizedPassword) {
      return NextResponse.json({ success: false, message: 'User ID dan Password wajib diisi.' });
    }

    const clientIp = getClientIp(request);
    const loginRate = checkRateLimit(`${clientIp}:${normalizedUserId.toLowerCase()}`, {
      prefix: 'auth-login',
      windowMs: 60000,
      max: 15,
    });
    if (!loginRate.allowed) {
      return NextResponse.json(
        {
          success: false,
          message: `Terlalu banyak percobaan login untuk akun ini. Coba lagi dalam ${loginRate.retryAfterSeconds} detik.`,
        },
        { status: 429, headers: { 'Retry-After': String(loginRate.retryAfterSeconds) } }
      );
    }

    // Cari user di database dengan lookup terindeks (fallback escaped ILIKE hanya untuk mixed-case)
    let user = null;
    try {
      user = await findUserByIdForAuth(
        normalizedUserId,
        'user_id, nama, password, role, kelas, nip, nis, session_token, is_active'
      );
    } catch (lookupErr) {
      console.error('[login] Gagal query user setelah 3x:', lookupErr);
      return NextResponse.json(
        { success: false, message: 'Koneksi database sedang sibuk. Silakan coba lagi.' },
        { status: 503 }
      );
    }

    if (!user) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    if (!verifyPassword(normalizedPassword, user.password)) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    if (!user.is_active) {
      return NextResponse.json({ success: false, message: 'Akun Anda dinonaktifkan. Hubungi Admin.' });
    }

    const role = user.role;
    const isStaff = isStaffRole(role);
    if (isAdminLogin && !isStaff) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let examData = null;
    let cachedCfgMap: Record<string, string> | null = null;

    if (role === 'Siswa') {
      if (!pin) {
        return NextResponse.json({ success: false, message: 'Siswa wajib mengisi PIN Sesi Ujian.' });
      }

      const cfgMap = await getCachedConfigMap();
      cachedCfgMap = cfgMap;

      const browserHeader =
        request.headers.get(EXAM_BROWSER_HEADER_NAME) ||
        request.headers.get('x-smansasih-exam-browser');
      const browserCheck = isExamBrowserAllowed({
        userAgent: request.headers.get('user-agent'),
        browserHeader,
        isStandalone:
          Boolean(body?.isStandalone) ||
          request.headers.get(EXAM_STANDALONE_HEADER_NAME) === 'true',
        configMap: cfgMap,
      });
      if (!browserCheck.allowed) {
        return NextResponse.json({
          success: false,
          message: browserCheck.message,
        });
      }

      if (cfgMap.exam_ip_restriction_enabled === 'true' && cfgMap.exam_allowed_ips?.trim()) {
        const clientIp = getClientIp(request);
        if (!isIpAllowed(clientIp, cfgMap.exam_allowed_ips)) {
          return NextResponse.json({
            success: false,
            message: `Akses ditolak: Anda mencoba login di luar jaringan resmi sekolah yang diizinkan (IP terdeteksi: ${clientIp}). Hubungi pengawas/proktor.`,
          });
        }
      }

      const check = await validateExamPIN(String(pin), String(user.kelas || ''));
      if (!check.valid || !check.data) {
        return NextResponse.json({ success: false, message: check.message });
      }

      const [countedExamData, existingRes] = await Promise.all([
        attachQuestionCount(check.data),
        supabaseAdmin
          .from('responses')
          .select('response_id, status')
          .eq('user_id', user.user_id)
          .eq('exam_id', check.data.id)
          .limit(1),
      ]);

      examData = countedExamData;
      const existing = existingRes.data;

      if (existing && existing.length > 0) {
        const resp = existing[0];
        const st = String(resp.status).toLowerCase();
        if (st === 'curang') {
          return NextResponse.json({
            success: false,
            message: 'Akses ujian ditutup oleh admin karena pelanggaran. Hubungi pengawas. Login ulang dibuka setelah data rekap dihapus admin.',
          });
        }
        if (st === 'in progress') {
          const activeSessionToken = String(user.session_token || '').trim();
          if (activeSessionToken) {
            return NextResponse.json({
              success: false,
              message: 'Sesi ujian Anda masih aktif. Login ulang dikunci. Hubungi admin untuk Reset di Monitor Ujian atau Hapus di Rekap Nilai.',
            });
          }
        }
        if (st === 'completed' || st === 'selesai') {
          const token = uuidv4();
          const tokenSaved = await persistSessionToken(user.user_id, token);
          if (!tokenSaved) {
            return NextResponse.json({ success: false, message: 'Gagal menyimpan sesi login. Silakan coba lagi.' });
          }

          const showExamResult = cfgMap.show_exam_result !== 'false';
          const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));
          const uid = user.user_id;
          const nama = user.nama;
          const displayStudentKelas = formatClassCsvDisplay(user.kelas, ', ');
          const kelas = displayStudentKelas || '-';
          const examIdVal = examData?.id || '';
          const examSubjectVal = examData?.subject || '';

          after(async () => {
            await touchUserPresence({
              userId: uid,
              nama,
              role,
              kelas,
              activity: 'Melihat Hasil Ujian',
              currentPath: '/exam/result',
              examId: examIdVal,
              examSubject: examSubjectVal,
              deviceLabel,
              force: true,
            });
          });

          const kepsekMessages = resolveActiveKepsekMessagesForViewer(
            parseKepsekMessagesConfig(cfgMap),
            { role, userId: user.user_id }
          );

          return NextResponse.json({
            success: true,
            token,
            role,
            userID: user.user_id,
            username: user.nama,
            nip: user.nip || '',
            nis: user.nis || '',
            kelas: displayStudentKelas || '',
            examData,
            viewResultsOnly: true,
            responseId: resp.response_id,
            showExamResult,
            kepsekMessages,
          });
        }
      }
    }

    const token = uuidv4();
    const tokenSaved = await persistSessionToken(user.user_id, token, {
      allowMultiSession: isStaff,
      existingToken: user.session_token,
    });
    if (!tokenSaved) {
      return NextResponse.json({ success: false, message: 'Gagal menyimpan sesi login. Silakan coba lagi.' });
    }

    const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));
    const uid = user.user_id;
    const nama = user.nama;
    const displayUserKelas =
      role === 'Guru'
        ? formatGuruAssignmentDisplay(user.kelas)
        : formatClassCsvDisplay(user.kelas, ', ');
    const kelas = displayUserKelas || '-';
    const examIdVal = examData?.id || '';
    const examSubjectVal = examData?.subject || '';

    const cfgMap = cachedCfgMap || (await getCachedConfigMap());
    const loginUa = request.headers.get('user-agent') || '';
    const loginBrowserHeader =
      request.headers.get(EXAM_BROWSER_HEADER_NAME) ||
      request.headers.get('x-smansasih-exam-browser') ||
      '';
    const loginStandalone =
      Boolean(body?.isStandalone) ||
      request.headers.get(EXAM_STANDALONE_HEADER_NAME) === 'true';
    const parsedLoginDevice = parseDeviceDetails({
      userAgent: loginUa,
      browserHeader: loginBrowserHeader,
      allowedExamTokens: cfgMap.exam_browser_allowed_tokens,
      hints: { isStandalone: loginStandalone },
    });
    const loginNet = extractNetworkLocation(request);

    after(async () => {
      await touchUserPresence({
        userId: uid,
        nama,
        role,
        kelas,
        activity: role === 'Siswa' ? 'Memulai Ujian' : 'Dashboard',
        currentPath: role === 'Siswa' ? '/exam' : '/dashboard',
        examId: examIdVal,
        examSubject: examSubjectVal,
        deviceLabel,
        force: true,
      });
      await saveUserDeviceTelemetry({
        user_id: uid,
        nama: String(nama || uid),
        role,
        kelas,
        device_category: parsedLoginDevice.deviceCategory,
        device_brand: parsedLoginDevice.deviceBrand,
        device_model: parsedLoginDevice.deviceModel,
        os_name: parsedLoginDevice.osName,
        browser_name: parsedLoginDevice.browserName,
        is_exam_browser: parsedLoginDevice.isExamBrowser,
        is_standalone: parsedLoginDevice.isStandalone,
        ip_address: loginNet.ipAddress,
        network_city: loginNet.networkCity,
        latitude: null,
        longitude: null,
        accuracy_meters: null,
        distance_meters: null,
        is_mock_location: false,
        location_permission: 'unknown',
        geofence_status: 'unconfigured',
        address_text: loginNet.networkCity,
        current_path: role === 'Siswa' ? '/exam' : '/dashboard',
        exam_id: examIdVal,
        user_agent: loginUa.slice(0, 300),
        updated_at: new Date().toISOString(),
      });
    });

    const kepsekMessages = resolveActiveKepsekMessagesForViewer(
      parseKepsekMessagesConfig(cfgMap),
      { role, userId: user.user_id }
    );

    return NextResponse.json({
      success: true,
      token,
      role,
      userID: user.user_id,
      username: user.nama,
      nip: user.nip || '',
      nis: user.nis || '',
      kelas: displayUserKelas || '',
      examData,
      kepsekMessages,
    });
  } catch (err) {
    console.error('Login error:', err);
    return NextResponse.json({ success: false, message: 'Terjadi kesalahan server.' }, { status: 500 });
  }
}
