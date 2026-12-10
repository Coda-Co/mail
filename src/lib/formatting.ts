// Message formatting: which key does what, and typed list markers.
import { matches, type KeyLike } from './shortcuts';

export type FormatCommand = 'bold' | 'italic' | 'underline' | 'bullets' | 'numbers' | 'indent' | 'outdent' | 'link';

/** Formatting shortcuts, as shown in the toolbar's tooltips. */
export const FORMAT_KEYS: Record<FormatCommand, string> = {
  bold: 'Mod+B',
  italic: 'Mod+I',
  underline: 'Mod+U',
  bullets: 'Mod+Shift+8',
  numbers: 'Mod+Shift+7',
  indent: 'Mod+]',
  outdent: 'Mod+[',
  link: 'Mod+K',
};

/** The formatting command for a key press in the editor, if any. */
export function formatForKey(e: KeyLike & { code?: string }, mac: boolean): FormatCommand | null {
  for (const cmd of ['bold', 'italic', 'underline', 'link', 'indent', 'outdent'] as const) {
    if (matches(e, FORMAT_KEYS[cmd], mac)) return cmd;
  }
  // Shift+8 types '*' and Shift+7 '&' on most layouts, so go by the physical key.
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (mod && e.shiftKey && !e.altKey) {
    if (e.code === 'Digit8') return 'bullets';
    if (e.code === 'Digit7') return 'numbers';
  }
  return null;
}

/** "- " or "* " at the start of a line starts a bulleted list; "1. " or "1) " a numbered one. */
export function listForMarker(textBeforeCaret: string): 'bullets' | 'numbers' | null {
  const t = textBeforeCaret.replace(/ /g, ' ');
  if (t === '-' || t === '*') return 'bullets';
  if (t === '1.' || t === '1)') return 'numbers';
  return null;
}

/** What someone types as a link address, made into one: "coda.co" → "https://coda.co". */
export function normaliseUrl(input: string): string {
  const url = input.trim();
  if (!url) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(url)) return `mailto:${url}`;
  return `https://${url.replace(/^\/+/, '')}`;
}
