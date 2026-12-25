import { expect, test } from '@playwright/test';

test.describe('lightweight router and eager initial hydration', () => {
  test('first-visit empty load skips rootEl.innerHTML reads, store-cart writes, and hydration warnings', async ({
    page,
  }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    await page.addInitScript(() => {
      window.__rootInnerHtmlReads = 0;
      window.__storeCartWrites = 0;

      const origSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function patchedSetItem(key, value) {
        if (key === 'store-cart') {
          window.__storeCartWrites += 1;
        }
        return origSetItem.call(this, key, value);
      };

      const innerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      if (innerHtmlDesc && innerHtmlDesc.get) {
        Object.defineProperty(Element.prototype, 'innerHTML', {
          configurable: true,
          enumerable: innerHtmlDesc.enumerable,
          get() {
            if (this && this.id === 'root') {
              window.__rootInnerHtmlReads += 1;
            }
            return innerHtmlDesc.get.call(this);
          },
          set(val) {
            return innerHtmlDesc.set.call(this, val);
          },
        });
      }
    });

    for (const route of ['/', '/shop', '/product/terracotta-vessel', '/cart']) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      const metrics = await page.evaluate(() => ({
        rootInnerHtmlReads: window.__rootInnerHtmlReads,
        storeCartWrites: window.__storeCartWrites,
      }));
      expect(metrics.rootInnerHtmlReads, `rootEl.innerHTML reads on ${route}`).toBe(0);
      expect(metrics.storeCartWrites, `localStorage.setItem('store-cart') calls on ${route}`).toBe(0);
    }

    expect(consoleErrors).toEqual([]);
  });

  test('supports SPA navigation, NavLink active classes, query params, decoded slugs, scroll reset, and history back/forward', async ({
    page,
  }) => {
    await page.goto('/');
    const homeNav = page.locator('.main-nav a', { hasText: 'Home' });
    const shopNav = page.locator('.main-nav a', { hasText: 'Shop' });

    await expect(homeNav).toHaveClass(/active/);
    await expect(homeNav).toHaveAttribute('aria-current', 'page');
    await expect(shopNav).not.toHaveClass(/active/);

    // Scroll down, then click a footer category link (/shop?category=vases)
    await page.evaluate(() => window.scrollTo(0, 800));
    await page.locator('.site-footer a', { hasText: 'Vases' }).click();

    await expect(page).toHaveURL(/\/shop\?category=vases$/);
    await expect(shopNav).toHaveClass(/active/);
    await expect(shopNav).toHaveAttribute('aria-current', 'page');
    await expect(homeNav).not.toHaveClass(/active/);
    await expect(page.getByTestId('results-count')).toContainText('12 pieces');
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    // Click another category button on /shop to ensure useSearchParams does not override local selection
    await page.getByTestId('category-all').click();
    await expect(page.getByTestId('results-count')).toContainText('48 pieces');

    // Navigate to a product via SPA click
    await page.locator('[data-testid="product-card"][data-slug="terracotta-vessel"]').first().click();
    await expect(page).toHaveURL(/\/product\/terracotta-vessel$/);
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
    await expect(homeNav).not.toHaveClass(/active/);
    await expect(shopNav).not.toHaveClass(/active/);

    // Browser back/forward navigation
    await page.goBack();
    await expect(page).toHaveURL(/\/shop\?category=vases$/);
    await expect(shopNav).toHaveClass(/active/);
    await expect(page.getByTestId('results-count')).toContainText('12 pieces');

    await page.goForward();
    await expect(page).toHaveURL(/\/product\/terracotta-vessel$/);
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');

    // Decoded :slug matching
    await page.goto('/product/terracotta%2Dvessel');
    await expect(page.getByTestId('product-title')).toHaveText('Terracotta Vessel');
  });

  test('restores saved cart and promo dismissal from localStorage without hydration warnings', async ({ page }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    await page.addInitScript(() => {
      window.localStorage.setItem('store-promo-dismissed', '1');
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
    });

    await page.goto('/cart');
    await expect(page.getByTestId('promo-banner')).toHaveCount(0);
    await expect(page.getByTestId('cart-count')).toHaveText('2');
    await expect(page.getByTestId('cart-item')).toHaveCount(1);
    await expect(page.getByTestId('cart-total')).toHaveText('$270.00');
    expect(consoleErrors).toEqual([]);
  });
});
