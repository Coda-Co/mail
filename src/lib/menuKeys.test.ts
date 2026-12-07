// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { matches, replayMenuKey, resolveShortcut } from './shortcuts';

describe('replaying macOS menu shortcuts', () => {
  it('reaches the same matching as a real Cmd key press', () => {
    const seen: string[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    window.addEventListener('keydown', (e) => {
      const id = resolveShortcut(e, false, true);
      if (id) {
        seen.push(id);
        e.preventDefault();
      }
    });
    expect(replayMenuKey('Mod+1', el)).toBe(true);
    expect(replayMenuKey('Mod+Shift+R', el)).toBe(true);
    expect(replayMenuKey('Mod+R', el)).toBe(true);
    expect(replayMenuKey('Mod+Enter', el)).toBe(true);
    expect(seen).toEqual(['goMail', 'replyAll', 'reply', 'send']);
  });

  it('reports a key nothing took, so the native edit action runs', () => {
    const el = document.createElement('input');
    document.body.appendChild(el);
    expect(replayMenuKey('Mod+V', el)).toBe(false);
  });

  it('reaches handlers on the focused element first', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    el.addEventListener('keydown', (e) => {
      if (matches(e, 'Mod+C', true)) e.preventDefault();
    });
    expect(replayMenuKey('Mod+C', el)).toBe(true);
  });
});
