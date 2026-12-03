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

async function collectClientHints(nativeInfo: NativeBridgeInfo | null): Promise<ClientHintsInput> {
  if (typeof window === 'undefined') return {};
  const nav = window.navigator as NavigatorWithUAData;
  const isStandalone = Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches || nav.standalone === true
  );

  let model = nativeInfo?.model || '';
  let platform = nav.userAgentData?.platform || '';
  let platformVersion = nativeInfo?.osVersion || '';
  const brand = nativeInfo?.brand || '';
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

async function collectGpsLocation(nativeInfo: NativeBridgeInfo | null): Promise<{
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  isMockLocation: boolean;
  permissionStatus: LocationPermissionState;
}> {
  const isMockLocation = Boolean(nativeInfo?.isMockLocation);

  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    if (
      nativeInfo &&
      Number.isFinite(Number(nativeInfo.latitude)) &&
      Number.isFinite(Number(nativeInfo.longitude))
    ) {
      return {
        latitude: Number(nativeInfo.latitude),
        longitude: Number(nativeInfo.longitude),
        accuracyMeters: Number.isFinite(Number(nativeInfo.accuracyMeters))
          ? Number(nativeInfo.accuracyMeters)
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
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finishWithNativeFallback = (permissionStatus: LocationPermissionState) => {
      if (settled) return;
      settled = true;
      if (
        nativeInfo &&
        Number.isFinite(Number(nativeInfo.latitude)) &&
        Number.isFinite(Number(nativeInfo.longitude))
      ) {
        resolve({
          latitude: Number(nativeInfo.latitude),
          longitude: Number(nativeInfo.longitude),
          accuracyMeters: Number.isFinite(Number(nativeInfo.accuracyMeters))
            ? Number(nativeInfo.accuracyMeters)
            : null,
          isMockLocation,
          permissionStatus: 'granted',
        });
        return;
      }
      resolve({
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        isMockLocation,
        permissionStatus,
      });
    };

    const timeoutGuard = window.setTimeout(() => {
      finishWithNativeFallback('unavailable');
    }, 9500);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.clearTimeout(timeoutGuard);
          if (settled) return;
          settled = true;
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMeters: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
            isMockLocation,
            permissionStatus: 'granted',
          });
        },
        (err) => {
          window.clearTimeout(timeoutGuard);
          const perm: LocationPermissionState =
            err?.code === 1 ? 'denied' : 'unavailable';
          finishWithNativeFallback(perm);
        },
        {
          enableHighAccuracy: true,
          timeout: 8500,
          maximumAge: 45_000,
        }
      );
    } catch {
      window.clearTimeout(timeoutGuard);
      finishWithNativeFallback('unavailable');
    }
  });
}

export default function DeviceTelemetryReporter({
  session,
  currentPath,
  onGeofenceUpdate,
  refreshSignal = 0,
}: DeviceTelemetryReporterProps) {
  const lastReportAtRef = useRef(0);
  const onGeofenceRef = useRef(onGeofenceUpdate);
  const userId = session?.userID || '';
  const token = session?.token || '';
  const examId = session?.examData?.id || '';

  useEffect(() => {
    onGeofenceRef.current = onGeofenceUpdate;
  }, [onGeofenceUpdate]);

  const sendTelemetry = useCallback(
    async (force: boolean) => {
      if (!userId || !token) return;
      const now = Date.now();
      if (!force && now - lastReportAtRef.current < 45_000) return;
      lastReportAtRef.current = now;

      try {
        const nativeInfo = readNativeBridge();
        const [hints, location] = await Promise.all([
          collectClientHints(nativeInfo),
          collectGpsLocation(nativeInfo),
        ]);

        const res = await fetch('/api/telemetry/report', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(hints.isStandalone ? { 'x-exam-standalone': 'true' } : {}),
          },
          body: JSON.stringify({
            userID: userId,
            token,
            path: currentPath,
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
    [userId, token, examId, currentPath]
  );

  useEffect(() => {
    if (!userId || !token) return;
    void sendTelemetry(true);

    const intervalId = window.setInterval(() => {
      if (!document.hidden) {
        void sendTelemetry(false);
      }
    }, 120_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [userId, token, sendTelemetry, refreshSignal]);

  return null;
}
