import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const FONTS_DIR = path.join(ROOT, 'public', 'fonts');
const EXPECTED_UNICODE_RANGE =
  'U+0020-007E, U+00A0, U+00A9, U+00B7, U+00D7, U+00E1, U+2013-2014, U+2018-2019, U+201C-201D, U+2026, U+2212, U+2733';

test.describe('subset WOFF2 fonts and unicode-range', () => {
  test('subset WOFF2 fonts are valid wOF2 files under 24 KB combined', async ({ request }) => {
    const fonts = ['Inter-Regular.woff2', 'Lora-Bold.woff2'];
    let totalBytes = 0;

    for (const file of fonts) {
      const diskBytes = fs.statSync(path.join(FONTS_DIR, file)).size;
      const res = await request.get(`/fonts/${file}`);
      expect(res.status(), `GET /fonts/${file}`).toBe(200);
      const body = await res.body();
      expect(body.length).toBe(diskBytes);
      expect(body.subarray(0, 4).toString('ascii')).toBe('wOF2');
      totalBytes += body.length;
    }

    expect(totalBytes).toBeLessThan(24 * 1024);
  });

  test('inlined CSS declares matching unicode-range for Kiln Sans and Kiln Serif', async ({ request }) => {
    const res = await request.get('/');
    expect(res.status()).toBe(200);
    const html = await res.text();
    const normalizeRange = (value) =>
      value
        .replace(/,\s+/g, ',')
        .replace(/U\+0+([0-9A-Fa-f]+)/g, 'U+$1')
        .replace(/-0+([0-9A-Fa-f]+)/g, '-$1')
        .toUpperCase();
    const expectedRange = normalizeRange(EXPECTED_UNICODE_RANGE);

    const sansMatch = html.match(/@font-face\{[^}]*font-family:"?Kiln Sans"?[^}]*\}/);
    const serifMatch = html.match(/@font-face\{[^}]*font-family:"?Kiln Serif"?[^}]*\}/);
    expect(sansMatch, 'Kiln Sans @font-face rule').toBeTruthy();
    expect(serifMatch, 'Kiln Serif @font-face rule').toBeTruthy();

    expect(normalizeRange(sansMatch[0])).toContain(`UNICODE-RANGE:${expectedRange}`);
    expect(normalizeRange(serifMatch[0])).toContain(`UNICODE-RANGE:${expectedRange}`);
  });
});
