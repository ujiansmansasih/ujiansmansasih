import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hashPassword, isPasswordHash, verifyPassword } from '../password';
import {
  canAccessDashboardPath,
  isAdminOrKepsekRole,
  isAdminOrSuperRole,
  isProtectedAccount,
  isSuperAdminAccount,
} from '../role-access';
import { checkRateLimit } from '../rate-limit';

describe('password scrypt hashing & legacy verification', () => {
  it('menghasilkan hash scrypt berbeda tiap pemanggilan dan memverifikasi dengan timingSafeEqual', () => {
    const hashA = hashPassword('rahasia123');
    const hashB = hashPassword('rahasia123');
    assert.equal(isPasswordHash(hashA), true);
    assert.equal(isPasswordHash(hashB), true);
    assert.notEqual(hashA, hashB);

    assert.equal(verifyPassword('rahasia123', hashA), true);
    assert.equal(verifyPassword('  rahasia123  ', hashA), true);
    assert.equal(verifyPassword('salah', hashA), false);
    assert.equal(verifyPassword('', hashA), false);
  });

  it('tetap kompatibel memverifikasi password plaintext legacy tanpa mutasi DB', () => {
    assert.equal(isPasswordHash('smansasih'), false);
    assert.equal(verifyPassword('smansasih', 'smansasih'), true);
    assert.equal(verifyPassword('smansasih2', 'smansasih'), false);
  });
});

describe('role-access untuk Super Admin & Kepala Sekolah', () => {
  it('mengenali Super Admin baik dari role Super Admin maupun akun smansasihsmart', () => {
    assert.equal(isSuperAdminAccount('Super Admin', 'admin_baru'), true);
    assert.equal(isSuperAdminAccount('Admin', 'smansasihsmart'), true);
    assert.equal(isSuperAdminAccount('Admin', 'SMANSASIHSMART'), true);
    assert.equal(isSuperAdminAccount('Admin', 'admin2'), false);
    assert.equal(isSuperAdminAccount('Kepala Sekolah', 'kepsek1'), false);

    assert.equal(isAdminOrSuperRole('Super Admin'), true);
    assert.equal(isAdminOrSuperRole('Admin'), true);
    assert.equal(isAdminOrSuperRole('Kepala Sekolah'), false);

    assert.equal(isAdminOrKepsekRole('Super Admin'), true);
    assert.equal(isAdminOrKepsekRole('Admin'), true);
    assert.equal(isAdminOrKepsekRole('Kepala Sekolah'), true);
    assert.equal(isAdminOrKepsekRole('Guru'), false);

    assert.equal(isProtectedAccount('Super Admin', 'sa1'), true);
    assert.equal(isProtectedAccount('Admin', 'smansasihsmart'), true);
    assert.equal(isProtectedAccount('Kepala Sekolah', 'kepsek1'), true);
    assert.equal(isProtectedAccount('Admin', 'admin2'), false);
  });

  it('memberikan akses penuh ke seluruh rute dashboard bagi Super Admin', () => {
    const routes = [
      '/dashboard',
      '/dashboard/users',
      '/dashboard/pengguna-online',
      '/dashboard/pantauan-lokasi',
      '/dashboard/kartu-ujian',
      '/dashboard/bank-soal',
      '/dashboard/bank-soal/progres-pengumpulan-soal',
      '/dashboard/exams',
      '/dashboard/monitor',
      '/dashboard/hasil',
      '/dashboard/results',
      '/dashboard/analisis-ujian',
      '/dashboard/remidi-ujian',
      '/dashboard/supervisi-ujian',
      '/dashboard/kisi-kisi',
      '/dashboard/pesan-ujian',
      '/dashboard/config',
    ];
    for (const route of routes) {
      assert.equal(canAccessDashboardPath('Super Admin', 'sa2', route), true);
      assert.equal(canAccessDashboardPath('Admin', 'smansasihsmart', route), true);
    }
  });

  it('memberikan akses penuh kepada Kepala Sekolah untuk semua 10 menunya termasuk Analisis Ujian', () => {
    const allowedKepsekRoutes = [
      '/dashboard',
      '/dashboard/bank-soal',
      '/dashboard/supervisi-ujian',
      '/dashboard/kisi-kisi',
      '/dashboard/bank-soal/progres-pengumpulan-soal',
      '/dashboard/monitor',
      '/dashboard/pengguna-online',
      '/dashboard/pantauan-lokasi',
      '/dashboard/hasil',
      '/dashboard/results',
      '/dashboard/analisis-ujian',
      '/dashboard/pesan-ujian',
    ];
    for (const route of allowedKepsekRoutes) {
      assert.equal(canAccessDashboardPath('Kepala Sekolah', 'kepsek1', route), true);
    }

    assert.equal(canAccessDashboardPath('Kepala Sekolah', 'kepsek1', '/dashboard/users'), false);
    assert.equal(canAccessDashboardPath('Kepala Sekolah', 'kepsek1', '/dashboard/config'), false);
    assert.equal(canAccessDashboardPath('Admin', 'admin_biasa', '/dashboard/config'), false);
    assert.equal(canAccessDashboardPath('Admin', 'admin_biasa', '/dashboard/pesan-ujian'), false);
    assert.equal(canAccessDashboardPath('Guru', 'guru1', '/dashboard/pesan-ujian'), false);
    assert.equal(canAccessDashboardPath('Guru', 'guru1', '/dashboard/pantauan-lokasi'), false);
    assert.equal(canAccessDashboardPath('Admin', 'admin_biasa', '/dashboard/pantauan-lokasi'), true);
    assert.equal(canAccessDashboardPath('Siswa', '12345', '/dashboard'), false);
  });
});

describe('rate-limit per akun per IP sekolah', () => {
  it('membatasi percobaan berulang pada akun yang sama tanpa memblokir siswa lain di IP yang sama', () => {
    const sharedSchoolIp = '103.10.20.30';
    for (let i = 0; i < 15; i++) {
      const res = checkRateLimit(`${sharedSchoolIp}:siswa_a`, {
        prefix: 'test-login',
        windowMs: 60000,
        max: 15,
      });
      assert.equal(res.allowed, true);
    }
    const blocked = checkRateLimit(`${sharedSchoolIp}:siswa_a`, {
      prefix: 'test-login',
      windowMs: 60000,
      max: 15,
    });
    assert.equal(blocked.allowed, false);

    const otherStudentSameIp = checkRateLimit(`${sharedSchoolIp}:siswa_b`, {
      prefix: 'test-login',
      windowMs: 60000,
      max: 15,
    });
    assert.equal(otherStudentSameIp.allowed, true);
  });
});
