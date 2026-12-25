import React from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from './lib/router.jsx';
import App from './App.jsx';
import Cart from './pages/Cart.jsx';
import Home from './pages/Home.jsx';
import NotFound from './pages/NotFound.jsx';
import Product from './pages/Product.jsx';
import Shop from './pages/Shop.jsx';

const SSR_PAGES = { Cart, Home, NotFound, Product, Shop };

export function render(url, initialData) {
  return renderToString(
    <React.StrictMode>
      <StaticRouter location={url}>
        <App initialData={initialData} pages={SSR_PAGES} />
      </StaticRouter>
    </React.StrictMode>,
  );
}
