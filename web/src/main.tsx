import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './base.css';
import './app.css';
import { App } from './App';

// A link or a file dropped on the window would have the browser open it in bateson's place, leaving whatever you were
// deciding. Outside a text field nothing is dropped, unless a page takes it (Interview takes a picture, and says so
// after this, which runs first).
const editable = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, [contenteditable]:not([contenteditable="false"])');
window.addEventListener('dragover', (e) => { if (!editable(e.target)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; } });
window.addEventListener('drop', (e) => { if (!editable(e.target)) e.preventDefault(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// What a load shows while the server is down, instead of the browser's own error page (web/public/sw.js). Only on
// the built app the server serves: the dev server's reloads are its own business.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
