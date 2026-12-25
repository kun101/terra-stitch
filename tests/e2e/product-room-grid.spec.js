import { expect, test } from '@playwright/test';

const DESKTOP_VIEWPORT = { width: 1280, height: 900 };
const MOBILE_VIEWPORT = { width: 412, height: 823 };
const PRODUCT_PATH = '/product/terracotta-vessel';

async function loadRoomSection(page) {
  await page.goto(PRODUCT_PATH, { waitUntil: 'networkidle' });
  const section = page.locator('.room-section');
  await expect(section).toBeVisible();
  await section.scrollIntoViewIfNeeded();

  await page.waitForFunction(() => {
    const img = document.querySelector('img[data-testid="room-preview"]');
    return Boolean(img && img.complete && img.naturalWidth > 0);
  });
}

test.describe('product room-section grid layout with ResponsiveImage', () => {
  test('aligns room-preview beside room-copy on desktop without 0px source tracks', async ({ page }) => {
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await loadRoomSection(page);

    const layout = await page.evaluate(() => {
      const section = document.querySelector('.room-section');
      const copy = document.querySelector('.room-copy');
      const img = document.querySelector('img[data-testid="room-preview"]');
      const sources = [...document.querySelectorAll('.room-section picture > source')];

      const sectionRect = section.getBoundingClientRect();
      const copyRect = copy.getBoundingClientRect();
      const imgRect = img.getBoundingClientRect();
      const sectionStyle = getComputedStyle(section);

      return {
        sourceCount: sources.length,
        sourceDisplays: sources.map((el) => getComputedStyle(el).display),
        columnGap: Number.parseFloat(sectionStyle.columnGap),
        paddingTop: Number.parseFloat(sectionStyle.paddingTop),
        paddingBottom: Number.parseFloat(sectionStyle.paddingBottom),
        borderTopWidth: Number.parseFloat(sectionStyle.borderTopWidth),
        borderBottomWidth: Number.parseFloat(sectionStyle.borderBottomWidth),
        sectionHeight: sectionRect.height,
        copy: {
          top: copyRect.top,
          bottom: copyRect.bottom,
          right: copyRect.right,
          height: copyRect.height,
          centerY: copyRect.top + copyRect.height / 2,
        },
        img: {
          top: imgRect.top,
          bottom: imgRect.bottom,
          left: imgRect.left,
          height: imgRect.height,
          centerY: imgRect.top + imgRect.height / 2,
        },
        currentSrc: img.currentSrc,
      };
    });

    expect(layout.sourceCount).toBe(2);
    expect(layout.sourceDisplays).toEqual(['none', 'none']);

    // Image is placed in column 2 beside .room-copy with a single 40px column gap.
    expect(Math.abs(layout.img.left - (layout.copy.right + layout.columnGap))).toBeLessThanOrEqual(2);

    // Vertically centered in the same grid row (not pushed to row 2 below .room-copy).
    expect(Math.abs(layout.img.centerY - layout.copy.centerY)).toBeLessThanOrEqual(2);
    expect(layout.img.top).toBeLessThan(layout.copy.bottom);

    // Section height equals the taller grid item plus vertical padding and border (no extra grid row).
    const expectedHeight =
      Math.max(layout.copy.height, layout.img.height) +
      layout.paddingTop +
      layout.paddingBottom +
      layout.borderTopWidth +
      layout.borderBottomWidth;
    expect(Math.abs(layout.sectionHeight - expectedHeight)).toBeLessThanOrEqual(2);

    // Responsive AVIF or WebP source selection remains active.
    expect(layout.currentSrc).toMatch(/\.(avif|webp)(\?.*)?$/i);
  });

  test('stacks room-preview directly below room-copy on mobile with a single row gap', async ({ page }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await loadRoomSection(page);

    const layout = await page.evaluate(() => {
      const section = document.querySelector('.room-section');
      const copy = document.querySelector('.room-copy');
      const img = document.querySelector('img[data-testid="room-preview"]');
      const sources = [...document.querySelectorAll('.room-section picture > source')];

      const sectionRect = section.getBoundingClientRect();
      const copyRect = copy.getBoundingClientRect();
      const imgRect = img.getBoundingClientRect();
      const sectionStyle = getComputedStyle(section);

      return {
        sourceCount: sources.length,
        sourceDisplays: sources.map((el) => getComputedStyle(el).display),
        rowGap: Number.parseFloat(sectionStyle.rowGap),
        paddingTop: Number.parseFloat(sectionStyle.paddingTop),
        paddingBottom: Number.parseFloat(sectionStyle.paddingBottom),
        borderTopWidth: Number.parseFloat(sectionStyle.borderTopWidth),
        borderBottomWidth: Number.parseFloat(sectionStyle.borderBottomWidth),
        sectionHeight: sectionRect.height,
        copy: {
          bottom: copyRect.bottom,
          height: copyRect.height,
        },
        img: {
          top: imgRect.top,
          height: imgRect.height,
        },
        currentSrc: img.currentSrc,
      };
    });

    expect(layout.sourceCount).toBe(2);
    expect(layout.sourceDisplays).toEqual(['none', 'none']);

    // Single 40px gap between .room-copy and room-preview (no extra 80px from two 0px source tracks).
    expect(Math.abs(layout.img.top - layout.copy.bottom - layout.rowGap)).toBeLessThanOrEqual(2);

    const expectedHeight =
      layout.copy.height +
      layout.rowGap +
      layout.img.height +
      layout.paddingTop +
      layout.paddingBottom +
      layout.borderTopWidth +
      layout.borderBottomWidth;
    expect(Math.abs(layout.sectionHeight - expectedHeight)).toBeLessThanOrEqual(2);

    // Responsive AVIF or WebP source selection remains active.
    expect(layout.currentSrc).toMatch(/\.(avif|webp)(\?.*)?$/i);
  });
});
