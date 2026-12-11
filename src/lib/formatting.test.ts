import { describe, expect, it } from 'vitest';
import { formatForKey, listForMarker, normaliseUrl } from './formatting';

const key = (k: string, o: Partial<{ code: string; meta: boolean; ctrl: boolean; shift: boolean; alt: boolean }> = {}) => ({
  key: k,
  code: o.code,
  metaKey: !!o.meta,
  ctrlKey: !!o.ctrl,
  shiftKey: !!o.shift,
  altKey: !!o.alt,
});

describe('formatting keys', () => {
  it('maps Mod letters on each platform', () => {
    expect(formatForKey(key('b', { meta: true }), true)).toBe('bold');
    expect(formatForKey(key('b', { ctrl: true }), false)).toBe('bold');
    expect(formatForKey(key('b', { ctrl: true }), true)).toBe(null);
    expect(formatForKey(key('i', { meta: true }), true)).toBe('italic');
    expect(formatForKey(key('u', { meta: true }), true)).toBe('underline');
    expect(formatForKey(key('k', { meta: true }), true)).toBe('link');
    expect(formatForKey(key(']', { meta: true }), true)).toBe('indent');
    expect(formatForKey(key('[', { meta: true }), true)).toBe('outdent');
    expect(formatForKey(key('b'), true)).toBe(null);
  });

  it('finds the list shortcuts by physical key, whatever Shift types', () => {
    expect(formatForKey(key('*', { meta: true, shift: true, code: 'Digit8' }), true)).toBe('bullets');
    expect(formatForKey(key('&', { ctrl: true, shift: true, code: 'Digit7' }), false)).toBe('numbers');
    // As replayed from the macOS menu.
    expect(formatForKey(key('8', { meta: true, shift: true, code: 'Digit8' }), true)).toBe('bullets');
    expect(formatForKey(key('8', { meta: true, code: 'Digit8' }), true)).toBe(null);
  });
});

describe('typed list markers', () => {
  it('starts lists from a marker alone at the start of a line', () => {
    expect(listForMarker('-')).toBe('bullets');
    expect(listForMarker('*')).toBe('bullets');
    expect(listForMarker('1.')).toBe('numbers');
    expect(listForMarker('1)')).toBe('numbers');
    expect(listForMarker('a -')).toBe(null);
    expect(listForMarker('2.')).toBe(null);
    expect(listForMarker('')).toBe(null);
  });
});

describe('link addresses', () => {
  it('adds a scheme where one is missing', () => {
    expect(normaliseUrl('example.com')).toBe('https://example.com');
    expect(normaliseUrl(' https://example.com/x ')).toBe('https://example.com/x');
    expect(normaliseUrl('someone@example.com')).toBe('mailto:someone@example.com');
    expect(normaliseUrl('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(normaliseUrl('tel:+441234')).toBe('tel:+441234');
    expect(normaliseUrl('  ')).toBe('');
  });
});
