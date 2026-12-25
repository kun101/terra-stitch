import { expect, test } from '@playwright/test';

test.describe('subsetted WOFF2 fonts and unicode-range declarations', () => {
  test('inlined CSS declares unicode-range on Kiln Sans and Kiln Serif @font-face rules', async ({ request }) => {
    const response = await request.get('/');
    expect(response.status()).toBe(200);
    const html = await response.text();

    const kilnSansBlock = html.match(/@font-face\s*\{[^}]*font-family:\s*["']?Kiln Sans["']?[^}]*\}/i);
    const kilnSerifBlock = html.match(/@font-face\s*\{[^}]*font-family:\s*["']?Kiln Serif["']?[^}]*\}/i);

    expect(kilnSansBlock).toBeTruthy();
    expect(kilnSerifBlock).toBeTruthy();
    expect(kilnSansBlock[0]).toMatch(/unicode-range\s*:\s*[^;}]*u\+0*20-0*7e/i);
    expect(kilnSerifBlock[0]).toMatch(/unicode-range\s*:\s*[^;}]*u\+0*20-0*7e/i);
    expect(kilnSansBlock[0]).toContain('/fonts/Inter-Regular.woff2');
    expect(kilnSerifBlock[0]).toContain('/fonts/Lora-Bold.woff2');
  });

  test('subsetted WOFF2 files are valid and significantly smaller than baseline', async ({ request }) => {
    const interRes = await request.get('/fonts/Inter-Regular.woff2');
    expect(interRes.status()).toBe(200);
    const interBuf = await interRes.body();
    expect(interBuf.subarray(0, 4).toString('ascii')).toBe('wOF2');
    expect(interBuf.length).toBeLessThan(15 * 1024);

    const loraRes = await request.get('/fonts/Lora-Bold.woff2');
    expect(loraRes.status()).toBe(200);
    const loraBuf = await loraRes.body();
    expect(loraBuf.subarray(0, 4).toString('ascii')).toBe('wOF2');
    expect(loraBuf.length).toBeLessThan(15 * 1024);

    expect(interBuf.length + loraBuf.length).toBeLessThan(26 * 1024);
  });

  test('browser loads subsetted Kiln Sans and Kiln Serif fonts cleanly', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    const loadedFonts = await page.evaluate(() =>
      [...document.fonts]
        .filter((f) => f.status === 'loaded')
        .map((f) => ({
          family: f.family.replace(/^["']|["']$/g, ''),
          unicodeRange: f.unicodeRange,
        })),
    );

    const sans = loadedFonts.find((f) => f.family === 'Kiln Sans');
    const serif = loadedFonts.find((f) => f.family === 'Kiln Serif');
    expect(sans).toBeTruthy();
    expect(serif).toBeTruthy();
    expect(sans.unicodeRange.toUpperCase()).not.toBe('U+0-10FFFF');
    expect(serif.unicodeRange.toUpperCase()).not.toBe('U+0-10FFFF');
    expect(sans.unicodeRange.toUpperCase()).toContain('U+20-7E');
    expect(serif.unicodeRange.toUpperCase()).toContain('U+20-7E');
  });
});
