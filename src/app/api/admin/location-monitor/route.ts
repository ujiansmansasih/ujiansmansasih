// src/app/api/admin/location-monitor/route.ts
// API Pantauan Lokasi, Merk/Tipe Perangkat, & Sistem seluruh user (Khusus Super Admin, Admin, Kepala Sekolah).

import { NextRequest, NextResponse } from 'next/server';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import {
  clampGeofenceRadiusMeters,
  evaluateLocationGeofence,
  resolveReadableAddress,
} from '@/lib/device-telemetry';
import { listAllDeviceTelemetry, StoredDeviceTelemetry } from '@/lib/device-telemetry-store';
import { ONLINE_WINDOW_SECONDS } from '@/lib/presence';
import { isSuperAdminAccount } from '@/lib/role-access';

export interface LocationMonitorItem extends StoredDeviceTelemetry {
  is_super_admin: boolean;
  is_online_now: boolean;
  maps_url: string | null;
}

export async function GET(request: NextRequest) {
  try {
    const { userID, token } = extractRequestCredentials(request);
    if (!userID || !token) {
      return NextResponse.json({ error: 'Parameter autentikasi tidak lengkap.' }, { status: 400 });
    }

    const requester = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!requester) {
      return NextResponse.json(
        { error: 'Akses ditolak. Menu ini hanya untuk Super Admin, Admin, dan Kepala Sekolah.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const hoursRaw = Number(searchParams.get('hours') || 24);
    const maxAgeHours = Number.isFinite(hoursRaw) ? Math.min(168, Math.max(1, Math.round(hoursRaw))) : 24;

    const [cfgMap, telemetryRes] = await Promise.all([
      getCachedConfigMap(),
      listAllDeviceTelemetry(maxAgeHours),
    ]);

    const geofenceEnabled = String(cfgMap.exam_geofence_enabled || '').trim() === 'true';
    const geofenceMode = String(cfgMap.exam_geofence_mode || '').trim() === 'block' ? 'block' : 'monitor';
    const radiusMeters = clampGeofenceRadiusMeters(cfgMap.exam_geofence_radius_m);
    const schoolLat = Number(cfgMap.exam_school_lat);
    const schoolLng = Number(cfgMap.exam_school_lng);
    const hasSchoolCoords =
      Number.isFinite(schoolLat) &&
      Number.isFinite(schoolLng) &&
      Math.abs(schoolLat) <= 90 &&
      Math.abs(schoolLng) <= 180 &&
      !(schoolLat === 0 && schoolLng === 0);

    const nowMs = Date.now();
    const onlineCutoffMs = nowMs - ONLINE_WINDOW_SECONDS * 1000;

    let addressLookupsLeft = 4;
    const enriched: LocationMonitorItem[] = [];

    for (const row of telemetryRes.rows) {
      const evaluated = evaluateLocationGeofence({
        latitude: row.latitude,
        longitude: row.longitude,
        isMockLocation: row.is_mock_location,
        permissionStatus: (row.location_permission as StoredDeviceTelemetry['location_permission']) as 'granted',
        configMap: cfgMap,
      });

      let addressText = row.address_text || '';
      if (!addressText && row.latitude !== null && row.longitude !== null && addressLookupsLeft > 0) {
        addressLookupsLeft -= 1;
        addressText = await resolveReadableAddress(row.latitude, row.longitude, row.network_city);
      }

      const updatedMs = Date.parse(row.updated_at);
      const isOnlineNow = Number.isFinite(updatedMs) && updatedMs >= onlineCutoffMs;
      const mapsUrl =
        row.latitude !== null && row.longitude !== null
          ? `https://www.google.com/maps?q=${row.latitude},${row.longitude}`
          : null;

      enriched.push({
        ...row,
        distance_meters: evaluated.distanceMeters ?? row.distance_meters,
        geofence_status: evaluated.status,
        address_text: addressText || row.network_city || '',
        is_super_admin: isSuperAdminAccount(row.role, row.user_id),
        is_online_now: isOnlineNow,
        maps_url: mapsUrl,
      });
    }

    const counts = {
      total: enriched.length,
      onlineNow: enriched.filter((r) => r.is_online_now).length,
      inSchool: enriched.filter((r) => r.geofence_status === 'in_school').length,
      outsideSchool: enriched.filter((r) => r.geofence_status === 'outside_school').length,
      mockGps: enriched.filter((r) => r.geofence_status === 'mock_gps').length,
      permissionDenied: enriched.filter((r) => r.geofence_status === 'permission_denied').length,
      examBrowserApk: enriched.filter((r) => r.is_exam_browser).length,
    };

    return NextResponse.json(
      {
        success: true,
        storageMode: telemetryRes.mode,
        serverTime: new Date(nowMs).toISOString(),
        schoolConfig: {
          enabled: geofenceEnabled,
          mode: geofenceMode,
          radiusMeters,
          hasSchoolCoords,
          schoolLat: hasSchoolCoords ? schoolLat : null,
          schoolLng: hasSchoolCoords ? schoolLng : null,
        },
        counts,
        users: enriched,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: 'Gagal memuat data pantauan lokasi & perangkat: ' + String(err) },
      { status: 500 }
    );
  }
}
