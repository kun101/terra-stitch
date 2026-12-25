import { expect, test } from '@playwright/test';

test.describe('product price chart lazy-loading', () => {
  test('defers loading Chart.js chunk on mobile until price chart nears viewport', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 823 });
    const chartChunkRequests = [];
    page.on('request', (request) => {
      if (/\/assets\/priceChart-[^/]+\.js$/.test(new URL(request.url()).pathname)) {
        chartChunkRequests.push(request.url());
      }
    });

    await page.addInitScript(() => {
      window.__chartDraws = 0;
      const origClearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas && this.canvas.closest('[data-testid="price-chart"]')) {
          window.__chartDraws += 1;
        }
        return origClearRect.apply(this, args);
      };
    });

    await page.goto('/product/terracotta-vessel', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
    await expect(page.getByTestId('price-chart').locator('canvas')).toBeVisible();

    // Below the mobile fold, Chart.js should not have been requested or drawn yet.
    expect(chartChunkRequests).toHaveLength(0);
    expect(await page.evaluate(() => window.__chartDraws)).toBe(0);

    // Scrolling the chart into view should fetch the async chunk and draw the chart.
    await page.getByTestId('price-chart').scrollIntoViewIfNeeded();
    await expect.poll(() => chartChunkRequests.length).toBe(1);
    await expect.poll(async () => page.evaluate(() => window.__chartDraws)).toBeGreaterThan(0);

    // Navigating to a related product should render the new product's chart when scrolled into view.
    await page.evaluate(() => {
      window.__chartDraws = 0;
    });
    const firstRelated = page.getByTestId('related-products').getByTestId('product-card').first();
    await firstRelated.scrollIntoViewIfNeeded();
    await firstRelated.click();
    await expect(page.getByTestId('product-title')).not.toHaveText('Terracotta Vessel');
    await page.getByTestId('price-chart').scrollIntoViewIfNeeded();
    await expect.poll(async () => page.evaluate(() => window.__chartDraws)).toBeGreaterThan(0);
  });
});
