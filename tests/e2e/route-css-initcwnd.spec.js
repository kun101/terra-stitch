import http from 'node:http';
import zlib from 'node:zlib';
import { expect, test } from '@playwright/test';

const INITCWND_LIMIT_BYTES = Math.floor(14.6 * 1024); // 14,950 bytes

function rawGet(baseURL, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseURL);
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

test.describe('route-split inline CSS, brotli 11 initcwnd budget, and trimmed bootstrap', () => {
  test('core SSR routes stay under 14.6 KB brotli with LCP preload tags included', async ({ baseURL }) => {
    for (const route of ['/', '/shop', '/product/terracotta-vessel']) {
      const res = await rawGet(baseURL, route, { 'Accept-Encoding': 'br, gzip' });
      expect(res.status, `status for ${route}`).toBe(200);
      expect(res.headers['content-encoding'], `br encoding for ${route}`).toBe('br');
      expect(
        res.body.length,
        `brotli SSR HTML for ${route} (${res.body.length} B) must stay below ${INITCWND_LIMIT_BYTES} B`,
      ).toBeLessThan(INITCWND_LIMIT_BYTES);

      const html = zlib.brotliDecompressSync(res.body).toString('utf8');
      expect(html).toContain('rel="preload"');
      expect(html).toContain('as="image"');
    }
  });

  test('each SSR route inlines only shared base CSS plus its own route CSS slice', async ({ request }) => {
    const cases = [
      {
        path: '/',
        mustInclude: ['.hero', '.featured-carousel', '.site-header'],
        mustExclude: ['.collection-banner', '.product-layout', '.cart-summary'],
      },
      {
        path: '/shop',
        mustInclude: ['.collection-banner', '.shop-toolbar', '.site-header'],
        mustExclude: ['.hero-scrim', '.product-layout', '.cart-summary'],
      },
      {
        path: '/product/terracotta-vessel',
        mustInclude: ['.product-layout', '.studio-note', '.site-header'],
        mustExclude: ['.hero-scrim', '.collection-banner', '.cart-summary'],
      },
      {
        path: '/cart',
        mustInclude: ['.cart-summary', '.cart-line', '.site-header'],
        mustExclude: ['.hero-scrim', '.collection-banner', '.product-layout'],
      },
      {
        path: '/this-route-does-not-exist',
        mustInclude: ['.not-found', '.site-header'],
        mustExclude: ['.hero-scrim', '.collection-banner', '.product-layout', '.cart-summary'],
      },
    ];

    for (const { path: routePath, mustInclude, mustExclude } of cases) {
      const html = await (await request.get(routePath)).text();
      const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
      expect(styleMatch, `inline <style> on ${routePath}`).toBeTruthy();
      const css = styleMatch[1];

      for (const selector of mustInclude) {
        expect(css, `${routePath} CSS should contain ${selector}`).toContain(selector);
      }
      for (const selector of mustExclude) {
        expect(css, `${routePath} CSS should omit ${selector}`).not.toContain(selector);
      }
    }
  });

  test('trimmed /shop and /product/:slug bootstrap omits unused fields while show-all-reviews loads all 60 reviews', async ({
    page,
    request,
  }) => {
    const shopHtml = await (await request.get('/shop')).text();
    const shopData = JSON.parse(shopHtml.match(/window\.__INITIAL_DATA__=(.*?);<\/script>/)[1]);
    expect(shopData.catalog).toHaveLength(48);
    const sampleShopItem = shopData.catalog[0];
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
      expect(sampleShopItem, `/shop bootstrap should strip ${strippedField}`).not.toHaveProperty(strippedField);
    }

    const productHtml = await (await request.get('/product/terracotta-vessel')).text();
    const productData = JSON.parse(productHtml.match(/window\.__INITIAL_DATA__=(.*?);<\/script>/)[1]);
    expect(productData.product.reviews).toHaveLength(5);
    expect(productData.product.reviewCount).toBe(60);
    expect(productData.product).not.toHaveProperty('related');
    expect(productData.productRelated).toHaveLength(4);
    expect(Object.keys(productData.productRelated[0]).sort()).toEqual([
      'badge',
      'categoryLabel',
      'compareAtPrice',
      'image',
      'name',
      'price',
      'rating',
      'slug',
    ]);

    const apiRequests = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/products/terracotta-vessel')) {
        apiRequests.push(req.url());
      }
    });

    await page.goto('/product/terracotta-vessel');
    await expect(page.locator('.review-total')).toHaveText('(60)');
    await expect(page.getByTestId('show-all-reviews')).toContainText('Show all 60 reviews');
    await expect(page.getByTestId('review-item')).toHaveCount(5);
    expect(apiRequests).toHaveLength(0);

    await page.getByTestId('show-all-reviews').click();
    await expect(page.getByTestId('review-item')).toHaveCount(60);
    await expect(page.getByTestId('show-all-reviews')).toHaveCount(0);
    expect(apiRequests.length).toBeGreaterThanOrEqual(1);
  });

  test('client-side navigation across all routes loads route styles cleanly with no runtime errors', async ({
    page,
  }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByTestId('hero')).toBeVisible();

    // Navigate / -> /shop
    await page.getByRole('link', { name: /^Shop$/ }).click();
    await expect(page).toHaveURL(/\/shop$/);
    await expect(page.locator('.collection-banner')).toBeVisible();
    await expect
      .poll(async () => page.locator('.collection-banner').evaluate((el) => getComputedStyle(el).position))
      .toBe('relative');

    // Navigate /shop -> /product/terracotta-vessel
    await page.locator('[data-testid="product-card"][data-slug="terracotta-vessel"]').click();
    await expect(page).toHaveURL(/\/product\/terracotta-vessel$/);
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
    await expect
      .poll(async () => page.locator('.product-layout').evaluate((el) => getComputedStyle(el).display))
      .toBe('grid');

    // Navigate /product/terracotta-vessel -> /cart
    await page.getByTestId('cart-link').click();
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.getByTestId('cart-empty')).toBeVisible();
    await expect
      .poll(async () => page.locator('.cart-empty').evaluate((el) => getComputedStyle(el).textAlign))
      .toBe('center');

    // Direct load /shop -> SPA navigate back to / (verifies trimmed /shop catalog does not break Home)
    await page.goto('/shop');
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(48);
    await page.locator('.brand').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('hero')).toBeVisible();
    await expect(page.locator('.featured-caption')).toContainText(/batch/i);

    expect(errors).toEqual([]);
  });
});
