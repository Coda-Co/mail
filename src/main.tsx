import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { App } from './App';
import { restorePaneWidths } from './components/Resizer';
import { api } from './api';

restorePaneWidths();

// A file dropped anywhere but a draft would otherwise make the web view open it in place of
// the app. Drafts accept their own drops: they call preventDefault first, and must be left
// alone here, or dropEffect 'none' would cancel their drop.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (e) => {
    if (e.dataTransfer?.types.includes('Files') && !e.defaultPrevented) {
      e.preventDefault();
      if (type === 'dragover') e.dataTransfer.dropEffect = 'none';
    }
  });
}

// Links in the app's own HTML (an event's description, say) would otherwise navigate the web
// view itself, replacing the app with the page. Send them to the default browser instead.
// Message bodies live in iframes and do the same in MessageBody. Links being written in an
// editor are left alone.
function externalLink(e: MouseEvent): string | null {
  const a = (e.target as Element | null)?.closest?.('a[href]');
  if (!a || (a as HTMLElement).isContentEditable) return null;
  const href = a.getAttribute('href') ?? '';
  return /^(https?:|mailto:|tel:|msteams:)/i.test(href.trim()) ? href.trim() : null;
}
window.addEventListener(
  'click',
  (e) => {
    const href = externalLink(e);
    if (!href) return;
    e.preventDefault();
    api.openExternal(href).catch(() => {});
  },
  true,
);
// Middle-click would open the link in a new web view window.
window.addEventListener(
  'auxclick',
  (e) => {
    if (e.button !== 1) return;
    const href = externalLink(e);
    if (!href) return;
    e.preventDefault();
    api.openExternal(href).catch(() => {});
  },
  true,
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
