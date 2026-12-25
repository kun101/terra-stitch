import { Suspense, lazy } from 'react';
import { IconSprite } from './components/Icon.jsx';
import PromoBanner from './components/PromoBanner.jsx';
import ScrollToTop from './components/ScrollToTop.jsx';
import SiteFooter from './components/SiteFooter.jsx';
import SiteHeader from './components/SiteHeader.jsx';
import { StoreProvider } from './context/StoreContext.jsx';
import { useRoute } from './lib/router.jsx';

export const PAGE_LOADERS = {
  Cart: () => import('./pages/Cart.jsx'),
  Home: () => import('./pages/Home.jsx'),
  NotFound: () => import('./pages/NotFound.jsx'),
  Product: () => import('./pages/Product.jsx'),
  Shop: () => import('./pages/Shop.jsx'),
};

export const DEFAULT_PAGES = {
  Cart: lazy(PAGE_LOADERS.Cart),
  Home: lazy(PAGE_LOADERS.Home),
  NotFound: lazy(PAGE_LOADERS.NotFound),
  Product: lazy(PAGE_LOADERS.Product),
  Shop: lazy(PAGE_LOADERS.Shop),
};

export default function App({ initialData = null, pages = DEFAULT_PAGES }) {
  const { key } = useRoute();
  const Page = pages[key] || pages.NotFound || DEFAULT_PAGES.NotFound;

  return (
    <StoreProvider initialData={initialData}>
      <IconSprite />
      <ScrollToTop />
      <PromoBanner />
      <SiteHeader />
      <main id="main">
        <Suspense fallback={<div className="route-fallback" aria-busy="true" />}>
          <Page />
        </Suspense>
      </main>
      <SiteFooter />
    </StoreProvider>
  );
}
