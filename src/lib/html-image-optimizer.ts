/**
 * Menambahkan atribut `loading="lazy"` dan `decoding="async"` pada tag `<img>`
 * di dalam HTML soal/opsi (misalnya hasil editor TinyMCE) tanpa mengubah URL atau gaya yang ada.
 */
export function optimizeEmbeddedHtmlImages(html: string): string {
  if (!html || !html.includes('<img')) return html;

  return html.replace(/<img\b([^>]*)>/gi, (fullMatch, rawAttrs: string) => {
    let attrs = rawAttrs || '';
    if (!/\bloading\s*=/i.test(attrs)) {
      attrs += ' loading="lazy"';
    }
    if (!/\bdecoding\s*=/i.test(attrs)) {
      attrs += ' decoding="async"';
    }
    return `<img${attrs}>`;
  });
}
