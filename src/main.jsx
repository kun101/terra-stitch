import React from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import App, { DEFAULT_PAGES, PAGE_LOADERS } from './App.jsx';
import { BrowserRouter, matchRoute } from './lib/router.jsx';
import './styles.css';

async function mount() {
  const initialData = typeof window !== 'undefined' ? window.__INITIAL_DATA__ || null : null;
  const rootEl = document.getElementById('root');
  const { key } = matchRoute(window.location.pathname);

  let initialPages = DEFAULT_PAGES;
  const loader = PAGE_LOADERS[key];
  if (loader) {
    try {
      const mod = await loader();
      initialPages = { ...DEFAULT_PAGES, [key]: mod.default };
    } catch {
      initialPages = DEFAULT_PAGES;
    }
  }

  const app = (
    <React.StrictMode>
      <BrowserRouter>
        <App initialData={initialData} pages={initialPages} />
      </BrowserRouter>
    </React.StrictMode>
  );

  if (Boolean(rootEl.firstElementChild)) {
    hydrateRoot(rootEl, app);
  } else {
    createRoot(rootEl).render(app);
  }
}

mount();
