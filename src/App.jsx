import { Suspense, lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { IconSprite } from './components/Icon.jsx';
import PromoBanner from './components/PromoBanner.jsx';
import ScrollToTop from './components/ScrollToTop.jsx';
import SiteFooter from './components/SiteFooter.jsx';
import SiteHeader from './components/SiteHeader.jsx';
import { StoreProvider } from './context/StoreContext.jsx';

const LazyCart = lazy(() => import('./pages/Cart.jsx'));
const LazyHome = lazy(() => import('./pages/Home.jsx'));
const LazyNotFound = lazy(() => import('./pages/NotFound.jsx'));
const LazyProduct = lazy(() => import('./pages/Product.jsx'));
const LazyShop = lazy(() => import('./pages/Shop.jsx'));

const DEFAULT_PAGES = {
  Cart: LazyCart,
  Home: LazyHome,
  NotFound: LazyNotFound,
  Product: LazyProduct,
  Shop: LazyShop,
};

export default function App({ initialData = null, pages = DEFAULT_PAGES }) {
  const { Cart, Home, NotFound, Product, Shop } = pages;
  return (
    <StoreProvider initialData={initialData}>
      <IconSprite />
      <ScrollToTop />
      <PromoBanner />
      <SiteHeader />
      <main id="main">
        <Suspense fallback={<div className="route-fallback" aria-busy="true" />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/shop" element={<Shop />} />
            <Route path="/product/:slug" element={<Product />} />
            <Route path="/cart" element={<Cart />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      <SiteFooter />
    </StoreProvider>
  );
}
