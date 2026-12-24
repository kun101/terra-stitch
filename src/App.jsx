import { Suspense, lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import PromoBanner from './components/PromoBanner.jsx';
import ScrollToTop from './components/ScrollToTop.jsx';
import SiteFooter from './components/SiteFooter.jsx';
import SiteHeader from './components/SiteHeader.jsx';
import { StoreProvider } from './context/StoreContext.jsx';

const Cart = lazy(() => import('./pages/Cart.jsx'));
const Home = lazy(() => import('./pages/Home.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));
const Product = lazy(() => import('./pages/Product.jsx'));
const Shop = lazy(() => import('./pages/Shop.jsx'));

export default function App() {
  return (
    <StoreProvider>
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
