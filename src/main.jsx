import React from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import App, { DEFAULT_PAGES, PAGE_LOADERS } from './App.jsx';
import { BrowserRouter, matchRoute } from './lib/router.jsx';
import './styles.css';

const initialData = typeof window !== 'undefined' ? window.__INITIAL_DATA__ || null : null;
const rootEl = document.getElementById('root');
const hasSsrHtml = Boolean(rootEl.firstElementChild);

async function mount() {
  let pages = DEFAULT_PAGES;
  const { route } = matchRoute(window.location.pathname);
  const loadPage = PAGE_LOADERS[route];
  if (loadPage) {
    try {
      const mod = await loadPage();
      if (mod?.default) {
        pages = { ...DEFAULT_PAGES, [route]: mod.default };
      }
    } catch {
      // Fall back to lazy route component
    }
  }

  const app = (
    <React.StrictMode>
      <BrowserRouter>
        <App initialData={initialData} pages={pages} />
      </BrowserRouter>
    </React.StrictMode>
  );

  if (hasSsrHtml) {
    hydrateRoot(rootEl, app);
  } else {
    createRoot(rootEl).render(app);
  }
}

mount();
