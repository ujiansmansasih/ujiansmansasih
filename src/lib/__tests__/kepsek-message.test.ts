import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampDurationSeconds,
  DEFAULT_KEPSEK_AVATAR_URL,
  getKepsekMessageStatus,
  KEPSEK_MESSAGES_CONFIG_KEY,
  KEPSEK_MESSAGE_TEMPLATES,
  parseKepsekMessagesConfig,
  resolveActiveKepsekMessagesForViewer,
  resolveEffectiveKepsekPhotoUrl,
  serializeKepsekMessagesConfig,
  type KepsekMessageItem,
  type KepsekMessagesConfig,
} from '../kepsek-message';

function makeMessage(overrides: Partial<KepsekMessageItem> = {}): KepsekMessageItem {
  return {
    id: 'msg-1',
    title: 'Pesan Kepala Sekolah',
    message: 'Selamat melaksanakan ujian dengan baik.',
    targetType: 'all',
    targetUserIds: [],
    durationSeconds: 8,
    isActive: true,
    activatedAt: '2026-12-03T07:00:00.000Z',
    startAt: null,
    endAt: null,
    createdAt: '2026-12-03T06:55:00.000Z',
    updatedAt: '2026-12-03T07:00:00.000Z',
    createdBy: 'kepsek',
    senderName: 'Drs. Ahmad',
    senderTitle: 'Kepala Sekolah',
    ...overrides,
  };
}

describe('kepsek-message helpers', () => {
  it('menyediakan template pesan siap pakai termasuk ucapan tata tertib ujian', () => {
    assert.ok(KEPSEK_MESSAGE_TEMPLATES.length >= 5);
    const allTemplate = KEPSEK_MESSAGE_TEMPLATES.find((t) => t.targetType === 'all');
    assert.ok(allTemplate);
    assert.match(allTemplate.message.toLowerCase(), /tata tertib ujian/);
  });

  it('hanya menampilkan pesan ketika diaktifkan oleh Kepala Sekolah dan masuk jadwal aktif', () => {
    const nowMs = Date.parse('2026-12-03T08:00:00.000Z');
    const draft = makeMessage({ id: 'draft', isActive: false });
    const scheduled = makeMessage({
      id: 'sched',
      isActive: true,
      startAt: '2026-12-03T09:00:00.000Z',
    });
    const expired = makeMessage({
      id: 'exp',
      isActive: true,
      endAt: '2026-12-03T07:30:00.000Z',
    });
    const active = makeMessage({
      id: 'act',
      isActive: true,
      startAt: '2026-12-03T07:00:00.000Z',
      endAt: '2026-12-03T10:00:00.000Z',
    });

    assert.equal(getKepsekMessageStatus(draft, nowMs), 'draft');
    assert.equal(getKepsekMessageStatus(scheduled, nowMs), 'scheduled');
    assert.equal(getKepsekMessageStatus(expired, nowMs), 'expired');
    assert.equal(getKepsekMessageStatus(active, nowMs), 'active');

    const cfg: KepsekMessagesConfig = {
      photoMode: 'real',
      photoUrl: 'https://example.com/kepsek.webp',
      senderName: 'Drs. Ahmad',
      senderTitle: 'Kepala Sekolah',
      messages: [draft, scheduled, expired, active],
    };

    const publicItems = resolveActiveKepsekMessagesForViewer(cfg, { role: 'Siswa', userId: '2026001' }, nowMs);
    assert.equal(publicItems.length, 1);
    assert.equal(publicItems[0].id, 'act');
    assert.equal(publicItems[0].photoUrl, 'https://example.com/kepsek.webp');
  });

  it('hanya menampilkan pesan setelah login dan memfilter target secara ketat sesuai role', () => {
    const nowMs = Date.parse('2026-12-03T08:00:00.000Z');
    const cfg: KepsekMessagesConfig = {
      photoMode: 'real',
      photoUrl: '/kepsek.webp',
      senderName: 'Kepala Sekolah',
      senderTitle: 'Kepala Sekolah',
      messages: [
        makeMessage({ id: 'm-all', targetType: 'all' }),
        makeMessage({ id: 'm-guru', targetType: 'all_guru' }),
        makeMessage({ id: 'm-guru-sp', targetType: 'specific_guru', targetUserIds: ['G001', 'G002'] }),
        makeMessage({ id: 'm-siswa', targetType: 'all_siswa' }),
        makeMessage({ id: 'm-siswa-sp', targetType: 'specific_siswa', targetUserIds: ['2026001'] }),
      ],
    };

    // Pengunjung yang belum login tidak menerima pesan apa pun
    assert.deepEqual(
      resolveActiveKepsekMessagesForViewer(cfg, null, nowMs).map((m) => m.id),
      []
    );

    // Admin / Kepala Sekolah setelah login hanya menerima target 'all'
    assert.deepEqual(
      resolveActiveKepsekMessagesForViewer(cfg, { role: 'Admin', userId: 'admin1' }, nowMs).map((m) => m.id),
      ['m-all']
    );

    // Guru G001 (case-insensitive)
    assert.deepEqual(
      resolveActiveKepsekMessagesForViewer(cfg, { role: 'Guru', userId: 'g001' }, nowMs).map((m) => m.id),
      ['m-all', 'm-guru', 'm-guru-sp']
    );

    // Guru G099 tidak menerima pesan guru tertentu
    assert.deepEqual(
      resolveActiveKepsekMessagesForViewer(cfg, { role: 'Guru', userId: 'G099' }, nowMs).map((m) => m.id),
      ['m-all', 'm-guru']
    );

    // Siswa 2026001
    assert.deepEqual(
      resolveActiveKepsekMessagesForViewer(cfg, { role: 'Siswa', userId: '2026001' }, nowMs).map((m) => m.id),
      ['m-all', 'm-siswa', 'm-siswa-sp']
    );

    // Siswa lain
    assert.deepEqual(
      resolveActiveKepsekMessagesForViewer(cfg, { role: 'Siswa', userId: '2026999' }, nowMs).map((m) => m.id),
      ['m-all', 'm-siswa']
    );
  });

  it('melakukan serialisasi & parsing dari map config serta membatasi durasi', () => {
    assert.equal(clampDurationSeconds(1), 4);
    assert.equal(clampDurationSeconds(100), 25);
    assert.equal(clampDurationSeconds('abc'), 8);

    const cfg: KepsekMessagesConfig = {
      photoMode: 'real',
      photoUrl: 'https://cdn.example/avatar.webp',
      senderName: 'Budi Santoso, M.Pd.',
      senderTitle: 'Kepala Sekolah',
      messages: [makeMessage({ durationSeconds: 99 })],
    };
    const serialized = serializeKepsekMessagesConfig(cfg);
    const parsed = parseKepsekMessagesConfig({ [KEPSEK_MESSAGES_CONFIG_KEY]: serialized });
    assert.equal(parsed.photoMode, 'real');
    assert.equal(parsed.photoUrl, 'https://cdn.example/avatar.webp');
    assert.equal(parsed.senderName, 'Budi Santoso, M.Pd.');
    assert.equal(parsed.messages[0].durationSeconds, 25);

    // Mendukung pergantian mode Foto Avatar vs Foto Riil tanpa menghapus URL foto riil
    assert.equal(
      resolveEffectiveKepsekPhotoUrl({ photoMode: 'avatar', photoUrl: 'https://cdn.example/avatar.webp' }),
      DEFAULT_KEPSEK_AVATAR_URL
    );
    assert.equal(
      resolveEffectiveKepsekPhotoUrl({ photoMode: 'real', photoUrl: 'https://cdn.example/avatar.webp' }),
      'https://cdn.example/avatar.webp'
    );
  });
});
