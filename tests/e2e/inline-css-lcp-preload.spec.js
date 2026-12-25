import { expect, test } from '@playwright/test';

const SCORED_ROUTES = [
  { path: '/', expectedPreloadSubstring: '/images/hero-' },
  { path: '/shop', expectedPreloadSubstring: '/images/collection-header-' },
  { path: '/product/terracotta-vessel', expectedPreloadSubstring: '/images/collection-header-' },
];

test.describe('inlined stylesheet and route LCP preloads', () => {
  for (const route of SCORED_ROUTES) {
    test(`${route.path} inlines styles, omits font preloads, and places LCP image preload first in <head>`, async ({
      request,
    }) => {
      const response = await request.get(route.path);
      expect(response.status()).toBe(200);
      const html = await response.text();
      const headMatch = html.match(/<head>([\s\S]*?)<\/head>/i);
      expect(headMatch).toBeTruthy();
      const head = headMatch[1];

      // Inlined stylesheet with @font-face declarations for both brand fonts
      expect(head).toMatch(/<style>[\s\S]*Kiln Sans[\s\S]*Kiln Serif[\s\S]*<\/style>/);

      // No external render-blocking stylesheet links
      expect(html).not.toMatch(/<link\b[^>]*\brel=["']stylesheet["']/i);

      // No eager font preloads contending with LCP image
      expect(html).not.toMatch(/<link\b[^>]*\bas=["']font["']/i);

      // Route LCP image preload is the first resource hint and precedes scripts
      const firstLinkMatch = head.match(/<link\b[^>]*>/i);
      expect(firstLinkMatch).toBeTruthy();
      const firstLink = firstLinkMatch[0];
      expect(firstLink).toContain('rel="preload"');
      expect(firstLink).toContain('as="image"');
      expect(firstLink).toContain('type="image/avif"');
      expect(firstLink).toContain('fetchpriority="high"');
      expect(firstLink).toContain(route.expectedPreloadSubstring);
      expect(firstLink).toContain('1000w');

      const firstLinkIndex = head.indexOf(firstLink);
      const firstScriptIndex = head.indexOf('<script');
      expect(firstScriptIndex).toBeGreaterThan(firstLinkIndex);
    });
  }

  test('/product/terracotta-vessel prioritizes studio-note-image instead of product-main-image', async ({
    request,
  }) => {
    const response = await request.get('/product/terracotta-vessel');
    expect(response.status()).toBe(200);
    const html = await response.text();

    // Head preloads collection-header banner with sizes matching studio-note-image
    expect(html).toContain('imagesizes="(max-width: 1180px) 100vw, 1140px"');

    const studioNoteImg = html.match(/<img\b[^>]*class="[^"]*studio-note-image[^"]*"[^>]*>/i);
    expect(studioNoteImg).toBeTruthy();
    expect(studioNoteImg[0]).toMatch(/fetchpriority="high"/i);

    const productMainImg = html.match(/<img\b[^>]*class="[^"]*product-main-image[^"]*"[^>]*>/i);
    expect(productMainImg).toBeTruthy();
    expect(productMainImg[0]).toMatch(/fetchpriority="low"/i);
    expect(productMainImg[0]).not.toMatch(/loading="lazy"/i);
  });
});
