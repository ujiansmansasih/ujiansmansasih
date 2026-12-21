import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeEmbeddedHtmlImages } from '../html-image-optimizer';

test('optimizeEmbeddedHtmlImages adds loading="lazy" and decoding="async" to embedded img tags', () => {
  const input = '<p>Perhatikan gambar: <img src="https://example.com/a.webp" alt="grafik" /></p>';
  const output = optimizeEmbeddedHtmlImages(input);
  assert.match(output, /loading="lazy"/);
  assert.match(output, /decoding="async"/);
  assert.match(output, /src="https:\/\/example\.com\/a\.webp"/);
});

test('optimizeEmbeddedHtmlImages preserves existing loading/decoding attributes and plain text', () => {
  const input = '<p>Teks biasa tanpa gambar</p>';
  assert.equal(optimizeEmbeddedHtmlImages(input), input);

  const already = '<img src="a.png" loading="eager" decoding="sync">';
  assert.equal(optimizeEmbeddedHtmlImages(already), already);
});
