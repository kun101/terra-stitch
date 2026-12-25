import { expect, test } from '@playwright/test';

const MOBILE_CONTEXT = {
  viewport: { width: 412, height: 823 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
};

test.describe('responsive image widths, logo optimization, and deferred carousel slides', () => {
  test('SSR LCP preload imagesrcset matches rendered picture source on /, /shop, and /product/:slug', async ({
    request,
  }) => {
    for (const route of ['/', '/shop', '/product/terracotta-vessel']) {
      const response = await request.get(route);
      expect(response.ok()).toBeTruthy();
      const html = await response.text();
      const match = html.match(
        /<link rel="preload" as="image" type="image\/avif" imagesrcset="([^"]+)" imagesizes="([^"]+)"/,
      );
      expect(match, `expected AVIF preload tag on ${route}`).not.toBeNull();
      const [, preloadSrcSet] = match;
      expect(html.includes(`srcSet="${preloadSrcSet}"`) || html.includes(`srcset="${preloadSrcSet}"`)).toBeTruthy();
      expect(preloadSrcSet).toContain('-200w.avif 200w');
      expect(preloadSrcSet).toContain('-520w.avif 520w');
      expect(preloadSrcSet).toContain('-1000w.avif 1000w');
    }
  });

  test('mobile home defers inactive carousel slides and mounts them on navigation', async ({ browser }) => {
    const context = await browser.newContext(MOBILE_CONTEXT);
    const page = await context.newPage();

    await page.goto('/', { waitUntil: 'networkidle' });

    const slides = page.getByTestId('carousel-slide');
    await expect(slides).toHaveCount(5);

    // Only the initial active slide mounts an <img>; inactive slides keep .carousel-slide-media
    await expect(page.locator('[data-testid="carousel-slide"] img')).toHaveCount(1);
    await expect(slides.nth(0).locator('img')).toHaveCount(1);
    await expect(slides.nth(1).locator('img')).toHaveCount(0);
    await expect(slides.nth(1).locator('.carousel-slide-media')).toHaveCount(1);

    // Clicking next mounts and loads slide 1 immediately
    await page.getByTestId('carousel-next').click();
    const slide1Img = slides.nth(1).locator('img');
    await expect(slide1Img).toHaveCount(1);
    await expect
      .poll(async () => slide1Img.evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBeTruthy();

    // Clicking prev twice wraps to slide 4 and mounts/loads it
    await page.getByTestId('carousel-prev').click();
    await page.getByTestId('carousel-prev').click();
    const slide4Img = slides.nth(4).locator('img');
    await expect(slide4Img).toHaveCount(1);
    await expect
      .poll(async () => slide4Img.evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBeTruthy();

    await context.close();
  });

  test('mobile routes select 520w product cards, 200w room thumbnail, and compressed 128w logo', async ({
    browser,
  }) => {
    // Home: compressed logo + 520w new-arrival cards
    {
      const context = await browser.newContext(MOBILE_CONTEXT);
      const page = await context.newPage();
      await page.goto('/', { waitUntil: 'networkidle' });
      const homeLogoSrc = await page.locator('.brand-mark img').evaluate((img) => img.currentSrc);
      expect(homeLogoSrc).toMatch(/\/images\/logo-128w\.(avif|webp)$/);

      const firstHomeCard = page.getByTestId('new-arrivals').getByTestId('product-image').first();
      await firstHomeCard.scrollIntoViewIfNeeded();
      await expect
        .poll(async () => firstHomeCard.evaluate((img) => img.currentSrc))
        .toMatch(/-520w\.(avif|webp)$/);
      await context.close();
    }

    // Shop: compressed logo + 520w product cards
    {
      const context = await browser.newContext(MOBILE_CONTEXT);
      const page = await context.newPage();
      await page.goto('/shop', { waitUntil: 'networkidle' });
      const shopLogoSrc = await page.locator('.brand-mark img').evaluate((img) => img.currentSrc);
      expect(shopLogoSrc).toMatch(/\/images\/logo-128w\.(avif|webp)$/);

      const firstShopCard = page.getByTestId('product-grid').getByTestId('product-image').first();
      await firstShopCard.scrollIntoViewIfNeeded();
      await expect
        .poll(async () => firstShopCard.evaluate((img) => img.currentSrc))
        .toMatch(/-520w\.(avif|webp)$/);
      await context.close();
    }

    // Product detail: compressed logo + 200w room-preview thumbnail
    {
      const context = await browser.newContext(MOBILE_CONTEXT);
      const page = await context.newPage();
      await page.goto('/product/terracotta-vessel', { waitUntil: 'networkidle' });
      const productLogoSrc = await page.locator('.brand-mark img').evaluate((img) => img.currentSrc);
      expect(productLogoSrc).toMatch(/\/images\/logo-128w\.(avif|webp)$/);

      const roomThumb = page.locator('.product-thumbs img[src="/images/room-preview.png"]');
      await roomThumb.scrollIntoViewIfNeeded();
      await expect
        .poll(async () => roomThumb.evaluate((img) => img.currentSrc))
        .toMatch(/\/images\/room-preview-200w\.(avif|webp)$/);
      await context.close();
    }
  });
});
