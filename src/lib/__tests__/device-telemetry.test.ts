import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateDistanceMeters,
  evaluateLocationGeofence,
  formatDistanceLabel,
  parseDeviceDetails,
} from '../device-telemetry';

describe('device-telemetry parser & geofence', () => {
  it('mengenali merk, type, OS, dan Exam Browser APK dari User-Agent dan Client Hints', () => {
    const parsed = parseDeviceDetails({
      userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 SMANSASIH-ExamBrowser/1.0',
      allowedExamTokens: 'SMANSASIH-ExamBrowser',
      hints: { brand: 'samsung', model: 'SM-A546E', platform: 'Android', platformVersion: '14' },
    });

    assert.equal(parsed.deviceCategory, 'HP');
    assert.equal(parsed.deviceBrand, 'Samsung');
    assert.equal(parsed.deviceModel, 'SM-A546E');
    assert.equal(parsed.osName, 'Android 14');
    assert.equal(parsed.isExamBrowser, true);
  });

  it('mengenali Laptop Windows dan iPhone Safari PWA dengan benar', () => {
    const win = parseDeviceDetails({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      hints: { platform: 'Windows', platformVersion: '15.0.0' },
    });
    assert.equal(win.deviceCategory, 'Laptop / PC');
    assert.equal(win.osName, 'Windows 11');
    assert.equal(win.browserName, 'Google Chrome');
    assert.equal(win.isExamBrowser, false);

    const ios = parseDeviceDetails({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
      hints: { isStandalone: true },
    });
    assert.equal(ios.deviceCategory, 'HP');
    assert.equal(ios.deviceBrand, 'Apple');
    assert.equal(ios.deviceModel, 'iPhone');
    assert.equal(ios.osName, 'iOS 17.4');
    assert.equal(ios.browserName, 'Safari PWA (Layar Utama)');
  });

  it('menghitung jarak Haversine dan mengevaluasi geofence dalam vs luar sekolah serta Fake GPS', () => {
    const schoolLat = -7.7681;
    const schoolLng = 113.1494;

    const nearDist = calculateDistanceMeters(schoolLat, schoolLng, -7.7684, 113.1496);
    assert.ok(nearDist >= 20 && nearDist <= 80);

    const inSchool = evaluateLocationGeofence({
      latitude: -7.7684,
      longitude: 113.1496,
      permissionStatus: 'granted',
      configMap: {
        exam_geofence_enabled: 'true',
        exam_geofence_mode: 'block',
        exam_geofence_radius_m: '150',
        exam_school_lat: String(schoolLat),
        exam_school_lng: String(schoolLng),
      },
    });
    assert.equal(inSchool.status, 'in_school');
    assert.equal(inSchool.blocked, false);

    const outside = evaluateLocationGeofence({
      latitude: -7.79,
      longitude: 113.18,
      permissionStatus: 'granted',
      configMap: {
        exam_geofence_enabled: 'true',
        exam_geofence_mode: 'block',
        exam_geofence_radius_m: '150',
        exam_school_lat: String(schoolLat),
        exam_school_lng: String(schoolLng),
      },
    });
    assert.equal(outside.status, 'outside_school');
    assert.equal(outside.mode, 'monitor');
    assert.equal(outside.blocked, false);
    assert.ok((outside.distanceMeters || 0) > 3000);
    assert.equal(formatDistanceLabel(1450), '1,45 km');

    const mockGps = evaluateLocationGeofence({
      latitude: schoolLat,
      longitude: schoolLng,
      isMockLocation: true,
      permissionStatus: 'granted',
      configMap: {
        exam_geofence_enabled: 'true',
        exam_geofence_mode: 'block',
        exam_geofence_radius_m: '150',
        exam_school_lat: String(schoolLat),
        exam_school_lng: String(schoolLng),
      },
    });
    assert.equal(mockGps.status, 'mock_gps');
    assert.equal(mockGps.mode, 'monitor');
    assert.equal(mockGps.blocked, false);

    const deniedGps = evaluateLocationGeofence({
      latitude: null,
      longitude: null,
      permissionStatus: 'denied',
      configMap: {
        exam_geofence_enabled: 'true',
        exam_geofence_mode: 'block',
        exam_geofence_radius_m: '150',
        exam_school_lat: String(schoolLat),
        exam_school_lng: String(schoolLng),
      },
    });
    assert.equal(deniedGps.status, 'permission_denied');
    assert.equal(deniedGps.blocked, false);
  });
});
