import { expect, test } from '@playwright/test';

test.describe('product page memoization and interaction regression', () => {
  test('size selection, quantity edits, and review expansion do not trigger Chart.js updates or computeRelated', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.__perfSpies = {
        chartClearRects: 0,
        similaritySplits: 0,
      };

      const origClearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas && this.canvas.closest('[data-testid="price-chart"]')) {
          window.__perfSpies.chartClearRects += 1;
        }
        return origClearRect.apply(this, args);
      };

      const origSplit = String.prototype.split;
      String.prototype.split = function (separator, limit) {
        if (separator instanceof RegExp && separator.source === '[^a-z]+') {
          window.__perfSpies.similaritySplits += 1;
        }
        return origSplit.call(this, separator, limit);
      };
    });

    await page.goto('/product/terracotta-vessel');
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
    await expect(page.getByTestId('price-chart').locator('canvas')).toBeVisible();
    await expect(page.getByTestId('related-products').getByTestId('product-card')).toHaveCount(4);
    await expect(page.getByTestId('review-item')).toHaveCount(5);

    // Scroll the chart into view to trigger lazy-loading, then confirm initial render occurred.
    await page.getByTestId('price-chart').scrollIntoViewIfNeeded();
    await expect
      .poll(async () => page.evaluate(() => window.__perfSpies.chartClearRects))
      .toBeGreaterThan(0);

    await page.evaluate(() => {
      window.__perfSpies.chartClearRects = 0;
      window.__perfSpies.similaritySplits = 0;
    });

    // Perform interactive updates that should not re-run Chart.js updates or computeRelated.
    await page.getByTestId('size-M').click();
    await page.getByTestId('size-L').click();
    await page.getByTestId('quantity-input').fill('3');
    await page.getByTestId('add-to-cart').click();
    await expect(page.getByTestId('cart-count')).toHaveText('3');
    await page.getByTestId('show-all-reviews').click();
    await expect(page.getByTestId('review-item')).toHaveCount(60);

    const spies = await page.evaluate(() => window.__perfSpies);
    expect(spies.chartClearRects).toBe(0);
    expect(spies.similaritySplits).toBe(0);
  });

  test('reviews format dates, relative ages, and ownership duration via Intl', async ({ page }) => {
    await page.goto('/product/terracotta-vessel');
    const firstReviewFooter = page.locator('[data-testid="review-item"] footer').first();
    await expect(firstReviewFooter).toBeVisible();

    const spans = await firstReviewFooter.locator('span').allInnerTexts();
    // spans: [location, formattedDate, age, size, used for N days, helpful]
    expect(spans[1]).toMatch(/^[A-Z][a-z]+, [A-Z][a-z]+ \d{1,2}, \d{4}$/);
    expect(spans[2]).toMatch(/\bago\b|\bin\b/i);
    expect(spans[4]).toMatch(/^used for \d+ days$/);
  });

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
