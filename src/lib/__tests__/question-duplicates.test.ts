import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findDuplicateQuestionGroups,
  pickDuplicateIdsToDelete,
  type DuplicateCheckableQuestion,
} from '../question-duplicates';

function makeBankQ(
  overrides: Partial<DuplicateCheckableQuestion> & Pick<DuplicateCheckableQuestion, 'bank_id'>
): DuplicateCheckableQuestion {
  return {
    subject: 'Matematika',
    kelas: 'X-A',
    type: 'PG',
    content: '<p>Berapakah 2 + 2?</p>',
    image_url: '',
    options: ['2', '3', '4', '5'],
    correct_answer: 'C',
    point: 10,
    jenis_ujian: 'PAS Ganjil',
    created_at: '2026-01-01T10:00:00Z',
    ...overrides,
  };
}

describe('question duplicate detection', () => {
  it('groups exact duplicates within the same subject, kelas, and period, ignoring HTML/whitespace differences', () => {
    const questions = [
      makeBankQ({
        bank_id: 'BNK-1',
        content: '<p>Berapakah   2 + 2?</p>',
        created_at: '2026-01-01T08:00:00Z',
      }),
      makeBankQ({
        bank_id: 'BNK-2',
        content: '<div>Berapakah 2 + 2?&nbsp;</div>',
        created_at: '2026-01-01T09:00:00Z',
      }),
      // Different class -> must NOT be grouped as duplicate
      makeBankQ({
        bank_id: 'BNK-3',
        kelas: 'X-B',
        content: '<p>Berapakah 2 + 2?</p>',
      }),
    ];

    const result = findDuplicateQuestionGroups(questions, { mode: 'exact' });
    assert.equal(result.totalGroups, 1);
    assert.equal(result.totalExtraCount, 1);
    assert.deepEqual(
      result.groups[0].items.map((i) => i.bank_id),
      ['BNK-1', 'BNK-2']
    );

    assert.deepEqual(pickDuplicateIdsToDelete(result.groups, 'keep-oldest'), ['BNK-2']);
    assert.deepEqual(pickDuplicateIdsToDelete(result.groups, 'keep-newest'), ['BNK-1']);
  });

  it('distinguishes questions with same text but different images', () => {
    const questions = [
      makeBankQ({
        bank_id: 'BNK-IMG-1',
        content: '<p>Perhatikan gambar berikut!</p>',
        image_url: 'https://example.com/a.png',
      }),
      makeBankQ({
        bank_id: 'BNK-IMG-2',
        content: '<p>Perhatikan gambar berikut!</p>',
        image_url: 'https://example.com/b.png',
      }),
    ];

    const result = findDuplicateQuestionGroups(questions, { mode: 'exact' });
    assert.equal(result.totalGroups, 0);
  });

  it('separates exact mode vs content mode when options differ', () => {
    const questions = [
      makeBankQ({
        bank_id: 'BNK-OPT-1',
        options: ['A', 'B', 'C', 'D'],
      }),
      makeBankQ({
        bank_id: 'BNK-OPT-2',
        options: ['1', '2', '3', '4'],
      }),
    ];

    const exactRes = findDuplicateQuestionGroups(questions, { mode: 'exact' });
    assert.equal(exactRes.totalGroups, 0);

    const contentRes = findDuplicateQuestionGroups(questions, { mode: 'content' });
    assert.equal(contentRes.totalGroups, 1);
    assert.equal(contentRes.totalExtraCount, 1);
  });

  it('supports archive period separation and ignorePeriod toggle', () => {
    const questions = [
      makeBankQ({
        bank_id: 'BNK-ARC-1',
        jenis_ujian: 'PTS Ganjil',
      }),
      makeBankQ({
        bank_id: 'BNK-ARC-2',
        jenis_ujian: 'PAS Ganjil',
      }),
    ];

    const samePeriodRes = findDuplicateQuestionGroups(questions, { mode: 'exact', ignorePeriod: false });
    assert.equal(samePeriodRes.totalGroups, 0);

    const crossPeriodRes = findDuplicateQuestionGroups(questions, { mode: 'exact', ignorePeriod: true });
    assert.equal(crossPeriodRes.totalGroups, 1);
    assert.equal(crossPeriodRes.totalExtraCount, 1);
  });
});
