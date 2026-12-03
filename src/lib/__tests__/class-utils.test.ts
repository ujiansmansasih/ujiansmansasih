import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  areClassTokensCompatible,
  countRegisteredRombelClasses,
  expandClassQueryAliases,
  filterRegularRombelClasses,
  formatClassCsvDisplay,
  formatClassListDisplay,
  formatClassTokenDisplay,
  formatGuruAssignmentDisplay,
  isRegularRombelClass,
  isSpecialSplitClass,
  matchesClassFilter,
  normalizeClassToken,
  parseClassCsv,
  sortClassLabels,
} from '../class-utils';

describe('class-utils alias & rombel rules', () => {
  it('meremap XII-IPA ke XII-A1 dan XII-IPS ke XII-A2 tanpa mengubah kelas lain', () => {
    assert.equal(normalizeClassToken('XII-IPA'), 'XII-A1');
    assert.equal(normalizeClassToken('XII IPA'), 'XII-A1');
    assert.equal(normalizeClassToken('XII_IPA'), 'XII-A1');
    assert.equal(normalizeClassToken('XII-IPS'), 'XII-A2');
    assert.equal(normalizeClassToken('XII IPS'), 'XII-A2');
    assert.equal(normalizeClassToken('XII-A1'), 'XII-A1');
    assert.equal(normalizeClassToken('XII-A2'), 'XII-A2');
    assert.equal(normalizeClassToken('XII-A'), 'XII-A');

    assert.equal(formatClassTokenDisplay('XII-IPA'), 'XII-A1');
    assert.equal(formatClassTokenDisplay('XII-IPS'), 'XII-A2');
    assert.equal(formatClassTokenDisplay('XII-B'), 'XII-B');
    assert.equal(formatClassTokenDisplay('-'), '-');

    assert.equal(
      formatClassCsvDisplay('XII-A, XII-IPA, XII-IPS, XII-A1'),
      'XII-A, XII-A1, XII-A2'
    );
  });

  it('memformat assignment guru agar XII-IPA/XII-IPS tampil sebagai XII-A1/XII-A2', () => {
    assert.equal(
      formatGuruAssignmentDisplay('Fisika:XII-IPA,Kimia:XII-IPS,Biologi:XII-A1|XII-IPS'),
      'Fisika:XII-A1,Kimia:XII-A2,Biologi:XII-A1|XII-A2'
    );
    assert.equal(formatGuruAssignmentDisplay('-'), '-');
  });

  it('mendukung kompatibilitas filter dua arah antara data lama dan label baru', () => {
    assert.equal(matchesClassFilter('XII-IPA', 'XII-A1'), true);
    assert.equal(matchesClassFilter('XII-A1', 'XII-IPA'), true);
    assert.equal(matchesClassFilter('XII-IPS', 'XII-A2'), true);
    assert.equal(matchesClassFilter('XII-A2', 'XII-IPS'), true);
    assert.equal(matchesClassFilter('XII-IPA, XII-B', 'XII-A1'), true);
    assert.equal(matchesClassFilter('XII-IPA', 'XII'), true);

    assert.equal(matchesClassFilter('XII-IPA', 'XII-A2'), false);
    assert.equal(matchesClassFilter('XII-A', 'XII-A1'), false);
    assert.equal(areClassTokensCompatible('XII-IPA', 'XII-A1'), true);
    assert.equal(areClassTokensCompatible('XII-IPS', 'XII-A1'), false);
    assert.deepEqual(parseClassCsv('XII-IPA, XII-IPS, XII-A1'), ['XII-A1', 'XII-A2']);
  });

  it('mengekspansi alias query database untuk .in("kelas", ...)', () => {
    const a1Aliases = expandClassQueryAliases('XII-A1');
    assert.ok(a1Aliases.includes('XII-A1'));
    assert.ok(a1Aliases.includes('XII-IPA'));

    const a2Aliases = expandClassQueryAliases('XII-IPS');
    assert.ok(a2Aliases.includes('XII-A2'));
    assert.ok(a2Aliases.includes('XII-IPS'));
  });

  it('menghitung 8 rombel reguler dan mengecualikan kelas pemecahan XII-A1/XII-A2 (alias XII-IPA/XII-IPS)', () => {
    assert.equal(isSpecialSplitClass('XII-IPA'), true);
    assert.equal(isSpecialSplitClass('XII-A1'), true);
    assert.equal(isSpecialSplitClass('XII-IPS'), true);
    assert.equal(isSpecialSplitClass('XII-A2'), true);
    assert.equal(isSpecialSplitClass('XII-A'), false);

    assert.equal(isRegularRombelClass('XII-A'), true);
    assert.equal(isRegularRombelClass('XII-IPA'), false);
    assert.equal(isRegularRombelClass('XII-A1'), false);
    assert.equal(isRegularRombelClass('XII-IPS'), false);
    assert.equal(isRegularRombelClass('XII-A2'), false);
    assert.equal(isRegularRombelClass('XII'), false);

    const tenRawClassesWithLegacy = [
      'X-A',
      'X-B',
      'X-C',
      'XI-A',
      'XI-B',
      'XI-C',
      'XII-A',
      'XII-IPA',
      'XII-IPS',
      'XII-B',
    ];
    assert.equal(countRegisteredRombelClasses(tenRawClassesWithLegacy), 8);
    assert.deepEqual(filterRegularRombelClasses(tenRawClassesWithLegacy), [
      'X-A',
      'X-B',
      'X-C',
      'XI-A',
      'XI-B',
      'XI-C',
      'XII-A',
      'XII-B',
    ]);

    const tenWithRenamedAndJenjang = [
      'X',
      'X-A',
      'X-B',
      'X-C',
      'XI-A',
      'XI-B',
      'XI-C',
      'XII-A',
      'XII-A1',
      'XII-A2',
      'XII-B',
      'XII',
    ];
    assert.equal(countRegisteredRombelClasses(tenWithRenamedAndJenjang), 8);

    assert.deepEqual(formatClassListDisplay(tenRawClassesWithLegacy), [
      'X-A',
      'X-B',
      'X-C',
      'XI-A',
      'XI-B',
      'XI-C',
      'XII-A',
      'XII-A1',
      'XII-A2',
      'XII-B',
    ]);
    assert.deepEqual(sortClassLabels(['XII-B', 'XII-A2', 'XII-A1', 'XII-A']), [
      'XII-A',
      'XII-A1',
      'XII-A2',
      'XII-B',
    ]);
  });
});
