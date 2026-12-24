import 'bootstrap/dist/css/bootstrap.css';
import '@fortawesome/fontawesome-free/css/all.css';
import 'core-js/stable';
import 'moment/min/locales';
import React from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './styles.css';

const initialData = typeof window !== 'undefined' ? window.__INITIAL_DATA__ || null : null;
const rootEl = document.getElementById('root');
const app = (
  <React.StrictMode>
    <BrowserRouter>
      <App initialData={initialData} />
    </BrowserRouter>
  </React.StrictMode>
);

if (rootEl.hasChildNodes() && rootEl.innerHTML.trim() && !rootEl.innerHTML.trim().startsWith('<!--ssr-html-->')) {
  hydrateRoot(rootEl, app);
} else {
  createRoot(rootEl).render(app);
}
