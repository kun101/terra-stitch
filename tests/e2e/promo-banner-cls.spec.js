import { expect, test } from '@playwright/test';

const PROMO_STORAGE_KEY = 'store-promo-dismissed';
const EXPECTED_PROMO_TEXT = 'Free studio shipping over $75 · Use code TERRA10 for 10% off your first order';
const MOBILE_VIEWPORT = { width: 412, height: 823 };

test.describe('promo banner synchronous mount and CLS', () => {
  test('renders promo banner immediately on initial mount without waiting', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('header.site-header');

    const banner = page.getByTestId('promo-banner');
    expect(await banner.isVisible()).toBe(true);
    await expect(banner).toContainText(EXPECTED_PROMO_TEXT);
    await expect(page.getByTestId('promo-dismiss')).toBeVisible();
  });

  test('stays hidden on initial mount when store-promo-dismissed is set to 1', async ({ page }) => {
    await page.addInitScript((key) => {
      window.localStorage.setItem(key, '1');
    }, PROMO_STORAGE_KEY);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('header.site-header');

    await expect(page.getByTestId('promo-banner')).toHaveCount(0);
    await page.waitForTimeout(1000);
    await expect(page.getByTestId('promo-banner')).toHaveCount(0);
  });

  for (const route of ['/', '/shop', '/product/terracotta-vessel']) {
    test(`records near-zero CLS on mobile viewport for ${route}`, async ({ page }) => {
      await page.setViewportSize(MOBILE_VIEWPORT);
      await page.addInitScript(() => {
        window.__clsValue = 0;
        if (typeof PerformanceObserver !== 'undefined') {
          try {
            const observer = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                if (!entry.hadRecentInput) {
                  window.__clsValue += entry.value;
                }
              }
            });
            observer.observe({ type: 'layout-shift', buffered: true });
          } catch {
            /* unsupported */
          }
        }
      });

      await page.goto(route, { waitUntil: 'networkidle' });
      await page.waitForSelector('header.site-header');
      expect(await page.getByTestId('promo-banner').isVisible()).toBe(true);

      await page.evaluate(async () => {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      await page.waitForTimeout(800);

      const cls = await page.evaluate(() => window.__clsValue);
      expect(cls).toBeLessThan(0.05);
    });
  }
});
