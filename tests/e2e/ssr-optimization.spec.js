import { expect, test } from '@playwright/test';

test.describe('SSR HTML optimization, modulepreload, and deferred vendors', () => {
  test('SSR HTML renders a single SVG defs sprite and uses <use href="#icon-..."> across routes', async ({
    request,
  }) => {
    for (const route of ['/', '/shop', '/product/terracotta-vessel']) {
      const response = await request.get(route);
      expect(response.ok()).toBeTruthy();
      const html = await response.text();

      expect((html.match(/<defs>/g) || []).length).toBe(1);
      expect((html.match(/<symbol /g) || []).length).toBe(8);
      expect((html.match(/<path fill="currentColor"/g) || []).length).toBe(8);
      expect((html.match(/<use href="#icon-/g) || []).length).toBeGreaterThan(20);
    }
  });

  test('SSR HTML injects route-specific modulepreload hints for all route patterns', async ({ request }) => {
    const expectedPatterns = [
      { route: '/', chunk: /\/assets\/Home-[^"]+\.js/ },
      { route: '/shop', chunk: /\/assets\/Shop-[^"]+\.js/ },
      { route: '/product/terracotta-vessel', chunk: /\/assets\/Product-[^"]+\.js/ },
      { route: '/cart', chunk: /\/assets\/Cart-[^"]+\.js/ },
      { route: '/non-existent-route', chunk: /\/assets\/NotFound-[^"]+\.js/ },
    ];

    for (const { route, chunk } of expectedPatterns) {
      const response = await request.get(route);
      expect(response.ok()).toBeTruthy();
      const html = await response.text();
      const preloads = html.match(/<link rel="modulepreload" href="[^"]+" \/>/g) || [];
      expect(preloads.length).toBeGreaterThan(0);
      expect(preloads.some((tag) => chunk.test(tag))).toBeTruthy();
    }
  });

  test('Home SSR embeds only Home subset with catalogComplete=false and skips initial full catalog fetch', async ({
    page,
    request,
  }) => {
    const html = await (await request.get('/')).text();
    const match = html.match(/window\.__INITIAL_DATA__=(.*?);<\/script>/);
    expect(match).not.toBeNull();
    const initialData = JSON.parse(match[1]);
    expect(initialData.catalogComplete).toBe(false);
    expect(initialData.catalog.length).toBeLessThanOrEqual(13);
    expect(initialData.catalog.length).toBeGreaterThanOrEqual(8);

    const apiCalls = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/products')) apiCalls.push(req.url());
    });

    await page.goto('/');
    await expect(page.getByTestId('carousel-slide')).toHaveCount(5);
    await expect(page.getByTestId('new-arrivals').getByTestId('product-card')).toHaveCount(8);
    expect(apiCalls).toHaveLength(0);

    await page.getByRole('link', { name: /^Shop$/ }).click();
    await expect(page).toHaveURL(/\/shop$/);
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(48);
    await expect(page.getByTestId('results-count')).toContainText('48 pieces');
    expect(apiCalls.some((url) => url.includes('/api/products?summary=1'))).toBeTruthy();

    await page.getByTestId('category-vases').click();
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(12);
    await page.getByTestId('search-input').fill('terracotta');
    await expect.poll(async () => page.getByTestId('product-grid').getByTestId('product-card').count()).toBeGreaterThan(0);
    expect(await page.getByTestId('product-grid').getByTestId('product-card').count()).toBeLessThan(12);
    await page.getByTestId('search-input').fill('');
    await page.getByTestId('category-all').click();
    await page.getByTestId('sort-select').selectOption('price-asc');
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(48);
  });

  test('vendor scripts defer past initial HTML without eager defer tags and initialize cleanly', async ({
    page,
    request,
  }) => {
    const html = await (await request.get('/')).text();
    expect(html).not.toMatch(/<script[^>]+src="\/vendor\/analytics\.js"[^>]*defer/);
    expect(html).not.toMatch(/<script[^>]+src="\/vendor\/chat-widget\.js"[^>]*defer/);

    await page.goto('/');
    await expect(page.getByTestId('chat-launcher')).toBeVisible();
    const hasTrack = await page.evaluate(() => typeof window.__tkAnalytics?.track === 'function');
    expect(hasTrack).toBe(true);
  });
});
