// src/app/api/telemetry/report/route.ts
// Endpoint pelaporan telemetri perangkat & lokasi GPS seluruh pengguna (Siswa, Guru, Admin, Kepsek).

import { randomUUID } from 'crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import {
  ClientHintsInput,
  evaluateLocationGeofence,
  extractNetworkLocation,
  LocationPermissionState,
  parseDeviceDetails,
  resolveReadableAddress,
} from '@/lib/device-telemetry';
import { saveUserDeviceTelemetry, StoredDeviceTelemetry } from '@/lib/device-telemetry-store';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase';
import { encodeExamLog } from '@/lib/exam-log';
import { formatClassCsvDisplay, formatGuruAssignmentDisplay } from '@/lib/class-utils';

const LOCATION_VIOLATION_THROTTLE_MS = 60_000;
const lastLocationViolationByKey = new Map<string, number>();

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      path?: string;
      examId?: string;
      force?: boolean;
      hints?: ClientHintsInput;
      location?: {
        latitude?: number | null;
        longitude?: number | null;
        accuracyMeters?: number | null;
        isMockLocation?: boolean;
        permissionStatus?: LocationPermissionState;
      };
    };

    const userID = String(body.userID || '').trim();
    const token = String(body.token || '').trim();
    if (!userID || !token) {
      return NextResponse.json({ ok: false, message: 'Parameter sesi tidak lengkap.' }, { status: 400 });
    }

    const rate = checkRateLimit(userID, {
      prefix: 'telemetry-report',
      windowMs: 60_000,
      max: 12,
    });
    if (!rate.allowed) {
      return NextResponse.json({ ok: true, rateLimited: true });
    }

    const [user, cfgMap] = await Promise.all([
      verifySessionUser(userID, token, { requireActive: true }),
      getCachedConfigMap(),
    ]);

    if (!user) {
      return NextResponse.json({ ok: false, message: 'Sesi tidak valid.' }, { status: 401 });
    }

    const { data: userMeta } = await supabaseAdmin
      .from('users')
      .select('nama')
      .eq('user_id', user.user_id)
      .maybeSingle();

    const userAgent = request.headers.get('user-agent') || '';
    const browserHeader =
      request.headers.get('x-simutu-exam-browser') ||
      request.headers.get('x-smansasih-exam-browser') ||
      '';

    const device = parseDeviceDetails({
      userAgent,
      browserHeader,
      allowedExamTokens: cfgMap.exam_browser_allowed_tokens,
      hints: {
        ...(body.hints || {}),
        isStandalone:
          Boolean(body.hints?.isStandalone) ||
          request.headers.get('x-exam-standalone') === 'true',
      },
    });

    const net = extractNetworkLocation(request);
    const rawLat = body.location?.latitude;
    const rawLng = body.location?.longitude;
    const latitude =
      rawLat !== null && rawLat !== undefined && Number.isFinite(Number(rawLat))
        ? Number(rawLat)
        : null;
    const longitude =
      rawLng !== null && rawLng !== undefined && Number.isFinite(Number(rawLng))
        ? Number(rawLng)
        : null;
    const rawAcc = body.location?.accuracyMeters;
    const accuracyMeters =
      rawAcc !== null && rawAcc !== undefined && Number.isFinite(Number(rawAcc))
        ? Math.round(Number(rawAcc))
        : null;
    const isMockLocation = Boolean(body.location?.isMockLocation);
    const permissionStatus: LocationPermissionState = body.location?.permissionStatus || 'unknown';

    const geofence = evaluateLocationGeofence({
      latitude,
      longitude,
      isMockLocation,
      permissionStatus,
      configMap: cfgMap,
    });

    const addressText = await resolveReadableAddress(latitude, longitude, net.networkCity);
    const cleanPath = String(body.path || '').trim().slice(0, 120);
    const cleanExamId = String(body.examId || '').trim().slice(0, 80);

    const displayKelas =
      user.role === 'Guru'
        ? formatGuruAssignmentDisplay(user.kelas) || '-'
        : formatClassCsvDisplay(user.kelas, ', ') || '-';

    const record: StoredDeviceTelemetry = {
      user_id: user.user_id,
      nama: String(userMeta?.nama || user.user_id),
      role: user.role,
      kelas: displayKelas,
      device_category: device.deviceCategory,
      device_brand: device.deviceBrand,
      device_model: device.deviceModel,
      os_name: device.osName,
      browser_name: device.browserName,
      is_exam_browser: device.isExamBrowser,
      is_standalone: device.isStandalone,
      ip_address: net.ipAddress,
      network_city: net.networkCity,
      latitude,
      longitude,
      accuracy_meters: accuracyMeters,
      distance_meters: geofence.distanceMeters,
      is_mock_location: isMockLocation,
      location_permission: permissionStatus,
      geofence_status: geofence.status,
      address_text: addressText,
      current_path: cleanPath,
      exam_id: cleanExamId,
      user_agent: userAgent.slice(0, 300),
      updated_at: new Date().toISOString(),
    };

    await saveUserDeviceTelemetry(record, { force: Boolean(body.force) });

    // Jika siswa di /exam terdeteksi Fake GPS atau di luar radius sekolah saat geofencing aktif, catat ke audit log ujian
    if (
      user.role === 'Siswa' &&
      cleanExamId &&
      geofence.enabled &&
      (geofence.status === 'mock_gps' || geofence.status === 'outside_school')
    ) {
      const throttleKey = `${user.user_id}:${cleanExamId}:${geofence.status}`;
      const lastLogged = lastLocationViolationByKey.get(throttleKey) || 0;
      if (Date.now() - lastLogged >= LOCATION_VIOLATION_THROTTLE_MS) {
        if (lastLocationViolationByKey.size > 1000) lastLocationViolationByKey.clear();
        lastLocationViolationByKey.set(throttleKey, Date.now());
        after(async () => {
          try {
            await supabaseAdmin.from('logs').insert({
              log_id: `LOG-LOC-${Date.now()}-${randomUUID().slice(0, 8)}`,
              user_id: user.user_id,
              exam_id: cleanExamId,
              violation_count: 0,
              details: encodeExamLog({
                eventType: 'VIOLATION_OTHER',
                source: 'location-geofence',
                message:
                  geofence.status === 'mock_gps'
                    ? `Fake GPS terdeteksi (${device.deviceBrand} ${device.deviceModel}).`
                    : `Siswa mengakses ujian dari luar radius sekolah (${geofence.distanceMeters ?? '-'} m, alamat: ${addressText || net.networkCity || '-'}).`,
                meta: {
                  geofenceStatus: geofence.status,
                  distanceMeters: geofence.distanceMeters,
                  latitude,
                  longitude,
                  ipAddress: net.ipAddress,
                  addressText,
                },
              }),
            });
          } catch {
            // Non-fatal
          }
        });
      }
    }

    return NextResponse.json(
      {
        ok: true,
        device,
        geofence,
        addressText,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json({ ok: false, message: String(err) }, { status: 500 });
  }
}
