'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { ClientHintsInput, GeofenceEvaluation, LocationPermissionState } from '@/lib/device-telemetry';

interface DeviceTelemetryReporterProps {
  session: {
    userID?: string;
    token?: string;
    role?: string;
    examData?: { id?: string } | null;
  } | null;
  currentPath: string;
  onGeofenceUpdate?: (geofence: GeofenceEvaluation) => void;
  refreshSignal?: number;
  geofenceEnabled?: boolean;
}

interface NativeBridgeInfo {
  brand?: string;
  model?: string;
  osVersion?: string;
  isMockLocation?: boolean;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    mobile?: boolean;
    platform?: string;
    getHighEntropyValues?: (hints: string[]) => Promise<{
      model?: string;
      platform?: string;
      platformVersion?: string;
    }>;
  };
  standalone?: boolean;
}

interface WindowWithNativeBridge extends Window {
  SimutuNativeBridge?: {
    getDeviceInfoJson?: () => string;
  };
}

function readNativeBridge(): NativeBridgeInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const bridge = (window as WindowWithNativeBridge).SimutuNativeBridge;
    const raw = bridge?.getDeviceInfoJson?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NativeBridgeInfo;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function collectClientHintsForClient(nativeInfo?: NativeBridgeInfo | null): Promise<ClientHintsInput> {
  const resolvedNative = nativeInfo !== undefined ? nativeInfo : readNativeBridge();
  if (typeof window === 'undefined') return {};
  const nav = window.navigator as NavigatorWithUAData;
  const isStandalone = Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches || nav.standalone === true
  );

  let model = resolvedNative?.model || '';
  let platform = nav.userAgentData?.platform || '';
  let platformVersion = resolvedNative?.osVersion || '';
  const brand = resolvedNative?.brand || '';
  const mobile = typeof nav.userAgentData?.mobile === 'boolean' ? nav.userAgentData.mobile : null;

  if (!model && nav.userAgentData?.getHighEntropyValues) {
    try {
      const high = await nav.userAgentData.getHighEntropyValues([
        'model',
        'platform',
        'platformVersion',
      ]);
      if (high?.model) model = high.model;
      if (high?.platform) platform = high.platform;
      if (high?.platformVersion) platformVersion = high.platformVersion;
    } catch {
      // Abaikan jika browser menolak high-entropy client hints
    }
  }

  return {
    brand: brand || null,
    model: model || null,
    platform: platform || null,
    platformVersion: platformVersion || null,
    mobile,
    isStandalone,
  };
}

function requestSinglePosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export async function collectGpsLocationForClient(nativeInfo?: NativeBridgeInfo | null): Promise<{
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  isMockLocation: boolean;
  permissionStatus: LocationPermissionState;
  errorDetail?: string;
}> {
  const resolvedNative = nativeInfo !== undefined ? nativeInfo : readNativeBridge();
  const isMockLocation = Boolean(resolvedNative?.isMockLocation);

  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    if (
      resolvedNative &&
      Number.isFinite(Number(resolvedNative.latitude)) &&
      Number.isFinite(Number(resolvedNative.longitude))
    ) {
      return {
        latitude: Number(resolvedNative.latitude),
        longitude: Number(resolvedNative.longitude),
        accuracyMeters: Number.isFinite(Number(resolvedNative.accuracyMeters))
          ? Math.round(Number(resolvedNative.accuracyMeters))
          : null,
        isMockLocation,
        permissionStatus: 'granted',
      };
    }
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      isMockLocation,
      permissionStatus: 'unavailable',
      errorDetail: 'Browser/perangkat tidak mendukung Geolocation API.',
    };
  }

  // Tahap 1: High-accuracy (GPS HP). Jika timeout / unavailable (sering terjadi di laptop atau di dalam ruangan),
  // lanjut otomatis ke Tahap 2 (Wi-Fi / OS Location Service dengan enableHighAccuracy: false).
  try {
    const pos = await requestSinglePosition({
      enableHighAccuracy: true,
      timeout: 6500,
      maximumAge: 60_000,
    });
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracyMeters: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
      isMockLocation,
      permissionStatus: 'granted',
    };
  } catch (err1) {
    const geoErr1 = err1 as GeolocationPositionError | undefined;
    if (geoErr1?.code === 1) {
      if (
        resolvedNative &&
        Number.isFinite(Number(resolvedNative.latitude)) &&
        Number.isFinite(Number(resolvedNative.longitude))
      ) {
        return {
          latitude: Number(resolvedNative.latitude),
          longitude: Number(resolvedNative.longitude),
          accuracyMeters: Number.isFinite(Number(resolvedNative.accuracyMeters))
            ? Math.round(Number(resolvedNative.accuracyMeters))
            : null,
          isMockLocation,
          permissionStatus: 'granted',
        };
      }
      const rawMsg = String(geoErr1.message || '').trim();
      let errorDetail = 'Izin lokasi ditolak di browser. Klik ikon info/gembok di sebelah URL lalu izinkan Lokasi.';
      if (/permissions policy/i.test(rawMsg)) {
        errorDetail = 'Header Permissions-Policy server memblokir geolocation.';
      } else if (/secure origin|https/i.test(rawMsg)) {
        errorDetail = 'Browser mewajibkan HTTPS (atau localhost) untuk membaca GPS.';
      }
      return {
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        isMockLocation,
        permissionStatus: 'denied',
        errorDetail,
      };
    }

    try {
      const pos2 = await requestSinglePosition({
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 300_000,
      });
      return {
        latitude: pos2.coords.latitude,
        longitude: pos2.coords.longitude,
        accuracyMeters: Number.isFinite(pos2.coords.accuracy) ? Math.round(pos2.coords.accuracy) : null,
        isMockLocation,
        permissionStatus: 'granted',
      };
    } catch (err2) {
      const geoErr2 = err2 as GeolocationPositionError | undefined;
      const perm: LocationPermissionState = geoErr2?.code === 1 ? 'denied' : 'unavailable';
      if (
        perm !== 'denied' &&
        resolvedNative &&
        Number.isFinite(Number(resolvedNative.latitude)) &&
        Number.isFinite(Number(resolvedNative.longitude))
      ) {
        return {
          latitude: Number(resolvedNative.latitude),
          longitude: Number(resolvedNative.longitude),
          accuracyMeters: Number.isFinite(Number(resolvedNative.accuracyMeters))
            ? Math.round(Number(resolvedNative.accuracyMeters))
            : null,
          isMockLocation,
          permissionStatus: 'granted',
        };
      }
      return {
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        isMockLocation,
        permissionStatus: perm,
        errorDetail: geoErr2?.message || geoErr1?.message || 'Lokasi perangkat belum dapat diambil.',
      };
    }
  }
}

/**
 * Mengambil koordinat GPS secara pasif tanpa memaksa atau memunculkan popup izin lokasi browser.
 * Hanya membaca GPS jika izin lokasi sudah berstatus 'granted' atau tersedia via bridge native.
 */
async function collectPassiveGpsLocationForClient(nativeInfo?: NativeBridgeInfo | null): Promise<{
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  isMockLocation: boolean;
  permissionStatus: LocationPermissionState;
}> {
  const resolvedNative = nativeInfo !== undefined ? nativeInfo : readNativeBridge();
  const isMockLocation = Boolean(resolvedNative?.isMockLocation);

  if (
    resolvedNative &&
    Number.isFinite(Number(resolvedNative.latitude)) &&
    Number.isFinite(Number(resolvedNative.longitude))
  ) {
    return {
      latitude: Number(resolvedNative.latitude),
      longitude: Number(resolvedNative.longitude),
      accuracyMeters: Number.isFinite(Number(resolvedNative.accuracyMeters))
        ? Math.round(Number(resolvedNative.accuracyMeters))
        : null,
      isMockLocation,
      permissionStatus: 'granted',
    };
  }

  if (typeof window === 'undefined' || !('geolocation' in navigator) || !navigator.permissions?.query) {
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      isMockLocation,
      permissionStatus: 'unknown',
    };
  }

  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    if (status.state !== 'granted') {
      return {
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        isMockLocation,
        permissionStatus: status.state === 'denied' ? 'denied' : 'prompt',
      };
    }
  } catch {
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      isMockLocation,
      permissionStatus: 'unknown',
    };
  }

  return collectGpsLocationForClient(resolvedNative);
}

async function isGeofenceFeatureEnabled(): Promise<boolean> {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) return false;
    const data = (await res.json()) as { config?: Record<string, string | undefined> };
    return String(data?.config?.exam_geofence_enabled || '').trim() === 'true';
  } catch {
    return false;
  }
}

export default function DeviceTelemetryReporter({
  session,
  currentPath,
  onGeofenceUpdate,
  refreshSignal = 0,
  geofenceEnabled: geofenceEnabledProp,
}: DeviceTelemetryReporterProps) {
  const lastReportAtRef = useRef(0);
  const onGeofenceRef = useRef(onGeofenceUpdate);
  const currentPathRef = useRef(currentPath);
  const userId = session?.userID || '';
  const token = session?.token || '';
  const examId = session?.examData?.id || '';

  useEffect(() => {
    currentPathRef.current = currentPath;
  }, [currentPath]);

  useEffect(() => {
    onGeofenceRef.current = onGeofenceUpdate;
  }, [onGeofenceUpdate]);

  const sendTelemetry = useCallback(
    async (force: boolean, knownGeofenceEnabled?: boolean) => {
      if (!userId || !token) return;
      const now = Date.now();
      if (!force && now - lastReportAtRef.current < 120_000) return;
      lastReportAtRef.current = now;

      try {
        const geofenceEnabled =
          typeof geofenceEnabledProp === 'boolean'
            ? geofenceEnabledProp
            : typeof knownGeofenceEnabled === 'boolean'
              ? knownGeofenceEnabled
              : await isGeofenceFeatureEnabled();

        const nativeInfo = readNativeBridge();
        const hints = await collectClientHintsForClient(nativeInfo);
        const location = geofenceEnabled
          ? await collectPassiveGpsLocationForClient(nativeInfo)
          : {
              latitude: null,
              longitude: null,
              accuracyMeters: null,
              isMockLocation: Boolean(nativeInfo?.isMockLocation),
              permissionStatus: 'unknown' as LocationPermissionState,
            };

        if (!geofenceEnabled && onGeofenceRef.current) {
          onGeofenceRef.current({
            enabled: false,
            mode: 'monitor',
            status: 'unconfigured',
            distanceMeters: null,
            allowedRadiusMeters: 150,
            blocked: false,
          });
        }

        const res = await fetch('/api/telemetry/report', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(hints.isStandalone ? { 'x-exam-standalone': 'true' } : {}),
          },
          body: JSON.stringify({
            userID: userId,
            token,
            path: currentPathRef.current,
            examId,
            force,
            hints,
            location,
          }),
          keepalive: true,
        });

        if (!res.ok) return;
        const json = (await res.json()) as {
          ok?: boolean;
          geofence?: GeofenceEvaluation;
        };
        if (json?.geofence && onGeofenceRef.current) {
          onGeofenceRef.current(json.geofence);
        }
      } catch {
        // Non-fatal: jangan ganggu aktivitas pengguna jika telemetri gagal
      }
    },
    [userId, token, examId, geofenceEnabledProp]
  );

  useEffect(() => {
    if (!userId || !token) return;
    let cancelled = false;
    let permissionStatusObj: PermissionStatus | null = null;

    const handlePermChange = () => {
      if (permissionStatusObj?.state === 'granted') {
        void sendTelemetry(true, true);
      }
    };

    void (async () => {
      const geofenceEnabled =
        typeof geofenceEnabledProp === 'boolean'
          ? geofenceEnabledProp
          : await isGeofenceFeatureEnabled();
      if (cancelled) return;
      void sendTelemetry(true, geofenceEnabled);

      if (geofenceEnabled && navigator.permissions?.query) {
        navigator.permissions
          .query({ name: 'geolocation' })
          .then((status) => {
            if (cancelled) return;
            permissionStatusObj = status;
            status.addEventListener('change', handlePermChange);
          })
          .catch(() => {});
      }
    })();

    const intervalId = window.setInterval(() => {
      if (!document.hidden) {
        void sendTelemetry(false);
      }
    }, 300_000);

    const handleNativeRefresh = () => {
      void sendTelemetry(true);
    };
    window.addEventListener('simutu-refresh-telemetry', handleNativeRefresh);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('simutu-refresh-telemetry', handleNativeRefresh);
      permissionStatusObj?.removeEventListener('change', handlePermChange);
    };
  }, [userId, token, sendTelemetry, refreshSignal, geofenceEnabledProp]);

  return null;
}
