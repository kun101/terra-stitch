import { expect, test } from '@playwright/test';

test.describe('lightweight router, eager hydration, and empty-visit mount behavior', () => {
  test('first-visit loads perform zero #root innerHTML reads, zero store-cart writes, and zero console errors', async ({
    page,
  }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    await page.addInitScript(() => {
      window.__rootInnerHtmlReads = 0;
      window.__cartStorageWrites = 0;

      const originalInnerHtml = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      if (originalInnerHtml?.get) {
        Object.defineProperty(Element.prototype, 'innerHTML', {
          configurable: true,
          get() {
            if (this && this.id === 'root') {
              window.__rootInnerHtmlReads += 1;
            }
            return originalInnerHtml.get.call(this);
          },
          set(value) {
            return originalInnerHtml.set.call(this, value);
          },
        });
      }

      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (key === 'store-cart') {
          window.__cartStorageWrites += 1;
        }
        return originalSetItem.call(this, key, value);
      };
    });

    for (const route of ['/', '/shop', '/product/terracotta-vessel']) {
      await page.goto(route, { waitUntil: 'networkidle' });
      const metrics = await page.evaluate(() => ({
        rootInnerHtmlReads: window.__rootInnerHtmlReads,
        cartStorageWrites: window.__cartStorageWrites,
        storedCart: window.localStorage.getItem('store-cart'),
      }));
      expect(metrics.rootInnerHtmlReads).toBe(0);
      expect(metrics.cartStorageWrites).toBe(0);
      expect(metrics.storedCart).toBeNull();
    }

    expect(consoleErrors).toEqual([]);
  });

  test('restores saved cart and promo dismissal cleanly without hydration errors and persists updates', async ({
    page,
  }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    await page.addInitScript(() => {
      window.localStorage.setItem(
        'store-cart',
        JSON.stringify([
          {
            id: 'terracotta-vessel-M',
            slug: 'terracotta-vessel',
            name: 'Terracotta Vessel',
            image: '/images/products/terracotta-vessel.png',
            size: 'M',
            price: 135,
            quantity: 2,
          },
        ]),
      );
      window.localStorage.setItem('store-promo-dismissed', '1');
    });

    await page.goto('/cart', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('promo-banner')).toHaveCount(0);
    await expect(page.getByTestId('cart-count')).toHaveText('2');
    await expect(page.getByTestId('cart-item')).toHaveCount(1);
    expect(consoleErrors).toEqual([]);

    await page.getByTestId('cart-remove').click();
    await expect(page.getByTestId('cart-empty')).toBeVisible();
    const persistedAfterRemove = await page.evaluate(() => window.localStorage.getItem('store-cart'));
    expect(persistedAfterRemove).toBe('[]');
  });

  test('supports SPA navigation, NavLink active states, query params, scroll reset, encoded slugs, and back/forward', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const homeNav = page.locator('nav.main-nav a', { hasText: 'Home' });
    const shopNav = page.locator('nav.main-nav a', { hasText: 'Shop' });

    await expect(homeNav).toHaveClass(/active/);
    await expect(homeNav).toHaveAttribute('aria-current', 'page');
    await expect(shopNav).not.toHaveClass(/active/);

    // Scroll down and click footer category link -> verifies query param parsing + scroll reset
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.locator('footer a[href="/shop?category=vases"]').click();
    await expect(page).toHaveURL(/\/shop\?category=vases$/);
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(12);
    await expect(shopNav).toHaveClass(/active/);
    await expect(shopNav).toHaveAttribute('aria-current', 'page');
    await expect(homeNav).not.toHaveClass(/active/);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Navigate to product detail
    await page.getByTestId('product-card').first().click();
    await expect(page).toHaveURL(/\/product\//);
    await expect(page.getByTestId('product-title')).toBeVisible();
    await expect(homeNav).not.toHaveClass(/active/);
    await expect(shopNav).not.toHaveClass(/active/);

    // Browser back and forward
    await page.goBack();
    await expect(page).toHaveURL(/\/shop\?category=vases$/);
    await expect(page.getByTestId('product-grid').getByTestId('product-card')).toHaveCount(12);

    await page.goForward();
    await expect(page).toHaveURL(/\/product\//);
    await expect(page.getByTestId('product-title')).toBeVisible();

    // Encoded slug routing
    await page.goto('/product/terracotta%2Dvessel', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
  });

  test('keeps non-initial routes lazy-loaded on initial Home load', async ({ page }) => {
    const requestedJs = [];
    page.on('request', (req) => {
      if (req.url().includes('/assets/') && req.url().endsWith('.js')) {
        requestedJs.push(new URL(req.url()).pathname);
      }
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    expect(requestedJs.some((p) => /\/assets\/Home-/.test(p))).toBeTruthy();
    expect(requestedJs.some((p) => /\/assets\/Shop-/.test(p))).toBeFalsy();
    expect(requestedJs.some((p) => /\/assets\/Cart-/.test(p))).toBeFalsy();
    expect(requestedJs.some((p) => /\/assets\/Product-/.test(p))).toBeFalsy();
  });
});
