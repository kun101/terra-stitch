import http from 'node:http';
import { expect, test } from '@playwright/test';

const INITCWND_BYTES = 14_950; // 14.6 KB

function fetchEncoded(baseURL, pathname, acceptEncoding) {
  const url = new URL(pathname, baseURL);
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        headers: { 'Accept-Encoding': acceptEncoding },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
  });
}

test.describe('route-split CSS, brotli 11, and trimmed SSR bootstrap', () => {
  for (const route of ['/', '/shop', '/product/terracotta-vessel']) {
    test(`${route} brotli SSR HTML stays below 14.6 KB initcwnd with preloads`, async ({ baseURL }) => {
      const response = await fetchEncoded(baseURL, route, 'br, gzip');
      expect(response.status).toBe(200);
      expect(response.headers['content-encoding']).toBe('br');
      expect(response.body.length).toBeLessThan(INITCWND_BYTES);
    });
  }

  test('each route inlines only base CSS plus its own route CSS slice and avoids duplicate initial fetch', async ({
    page,
    request,
  }) => {
    const [homeHtml, shopHtml, productHtml, cartHtml, notFoundHtml] = await Promise.all([
      request.get('/').then((r) => r.text()),
      request.get('/shop').then((r) => r.text()),
      request.get('/product/terracotta-vessel').then((r) => r.text()),
      request.get('/cart').then((r) => r.text()),
      request.get('/no-such-route').then((r) => r.text()),
    ]);

    expect(homeHtml).toContain('.featured-carousel');
    expect(homeHtml).not.toContain('.collection-banner');
    expect(homeHtml).not.toContain('.cart-summary');

    expect(shopHtml).toContain('.collection-banner');
    expect(shopHtml).not.toContain('.featured-carousel');
    expect(shopHtml).not.toContain('.cart-summary');

    expect(productHtml).toContain('.studio-note');
    expect(productHtml).not.toContain('.collection-banner');
    expect(productHtml).not.toContain('.featured-carousel');

    expect(cartHtml).toContain('.cart-summary');
    expect(cartHtml).not.toContain('.featured-carousel');
    expect(cartHtml).not.toContain('.collection-banner');

    expect(notFoundHtml).toContain('.not-found');
    expect(notFoundHtml).not.toContain('.featured-carousel');
    expect(notFoundHtml).not.toContain('.collection-banner');

    // Cold visit to / should not redundantly fetch the already-inlined Home CSS
    const cssRequests = [];
    page.on('request', (req) => {
      if (req.url().endsWith('.css')) cssRequests.push(req.url());
    });

    await page.goto('/');
    await expect(page.getByTestId('hero')).toBeVisible();
    expect(cssRequests).toHaveLength(0);

    // Client-side navigation across /shop -> /product/terracotta-vessel -> /cart loads route CSS automatically
    await page.getByRole('link', { name: /^Shop$/ }).click();
    await expect(page).toHaveURL(/\/shop$/);
    await expect(page.getByTestId('product-grid')).toBeVisible();
    expect(cssRequests.some((url) => /\/assets\/Shop-[^/]+\.css$/.test(url))).toBe(true);

    await page.locator('[data-testid="product-card"][data-slug="terracotta-vessel"]').first().click();
    await expect(page).toHaveURL(/\/product\/terracotta-vessel$/);
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
    expect(cssRequests.some((url) => /\/assets\/Product-[^/]+\.css$/.test(url))).toBe(true);

    await page.getByTestId('add-to-cart').click();
    await page.locator('.cart-link').click();
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.getByTestId('cart-item')).toHaveCount(1);
    expect(cssRequests.some((url) => /\/assets\/Cart-[^/]+\.css$/.test(url))).toBe(true);
  });

  test('/shop trims unused bootstrap fields while /api/products keeps full API shape', async ({ page, request }) => {
    const html = await (await request.get('/shop')).text();
    const match = html.match(/window\.__INITIAL_DATA__=(.*?);<\/script>/);
    expect(match).not.toBeNull();
    const initialData = JSON.parse(match[1]);

    expect(initialData.catalog).toHaveLength(48);
    const sample = initialData.catalog[0];
    for (const strippedField of [
      'materials',
      'attributes',
      'sizes',
      'edition',
      'sku',
      'ratingCount',
      'isPrimary',
      'isNew',
      'createdAt',
    ]) {
      expect(sample[strippedField]).toBeUndefined();
    }

    // JSON API endpoint must retain full shape
    const apiRes = await request.get('/api/products');
    expect(apiRes.ok()).toBeTruthy();
    const apiPayload = await apiRes.json();
    expect(apiPayload.total).toBe(48);
    expect(apiPayload.products[0].materials).toBeTruthy();
    expect(apiPayload.products[0].edition).toBeTruthy();
    expect(Array.isArray(apiPayload.products[0].reviews)).toBe(true);

    // Navigating from /shop to / still hydrates Home cleanly without crashing on edition.batch
    await page.goto('/shop');
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(48);
    await page.getByRole('link', { name: /^Home$/ }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('carousel-slide')).toHaveCount(5);
    await expect(page.locator('.featured-caption')).toContainText('from batch');
  });

  test('/product/terracotta-vessel bootstraps 5 reviews and loads all 60 on show-all-reviews click', async ({
    page,
    request,
  }) => {
    const html = await (await request.get('/product/terracotta-vessel')).text();
    const match = html.match(/window\.__INITIAL_DATA__=(.*?);<\/script>/);
    expect(match).not.toBeNull();
    const initialData = JSON.parse(match[1]);

    expect(initialData.product.reviews).toHaveLength(5);
    expect(initialData.product.reviewCount).toBe(60);
    expect(initialData.product.related).toBeUndefined();
    expect(initialData.productRelated).toHaveLength(4);
    expect(initialData.productRelated[0].description).toBeUndefined();

    const productApiRequests = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/products/terracotta-vessel')) {
        productApiRequests.push(req.url());
      }
    });

    await page.goto('/product/terracotta-vessel');
    await expect(page.locator('.review-total')).toHaveText('(60)');
    await expect(page.getByTestId('review-item')).toHaveCount(5);
    await expect(page.getByTestId('show-all-reviews')).toHaveText('Show all 60 reviews');
    expect(productApiRequests).toHaveLength(0);

    await page.getByTestId('show-all-reviews').click();
    await expect(page.getByTestId('review-item')).toHaveCount(60);
    expect(productApiRequests).toHaveLength(1);
    await expect(page.locator('.reviews-expanded')).toHaveText('Showing all 60 reviews for this piece.');
  });
});
