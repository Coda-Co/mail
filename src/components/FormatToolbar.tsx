import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Bold, IndentDecrease, IndentIncrease, Italic, Link, List, ListOrdered, Underline } from 'lucide-react';
import { format, type RichEditorHandle } from './RichEditor';
import { FORMAT_KEYS, formatForKey, listForMarker, normaliseUrl, type FormatCommand } from '../lib/formatting';
import { isMac, keyLabel } from '../lib/platform';
import { useCommand } from '../lib/commands';

interface Props {
  editor: RefObject<RichEditorHandle>;
  onChange: (html: string) => void;
}

type Active = Partial<Record<FormatCommand, boolean>>;

const BUTTONS: { cmd: FormatCommand; label: string; icon: typeof Bold; gapBefore?: boolean }[] = [
  { cmd: 'bold', label: 'Bold', icon: Bold },
  { cmd: 'italic', label: 'Italic', icon: Italic },
  { cmd: 'underline', label: 'Underline', icon: Underline },
  { cmd: 'bullets', label: 'Bulleted list', icon: List, gapBefore: true },
  { cmd: 'numbers', label: 'Numbered list', icon: ListOrdered },
  { cmd: 'outdent', label: 'Decrease indent', icon: IndentDecrease },
  { cmd: 'indent', label: 'Increase indent', icon: IndentIncrease },
  { cmd: 'link', label: 'Link', icon: Link, gapBefore: true },
];

const EXEC: Partial<Record<FormatCommand, string>> = {
  bold: 'bold',
  italic: 'italic',
  underline: 'underline',
  bullets: 'insertUnorderedList',
  numbers: 'insertOrderedList',
  indent: 'indent',
  outdent: 'outdent',
};

function selectionIn(el: HTMLElement): Selection | null {
  const sel = window.getSelection();
  return sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) ? sel : null;
}

function closestIn(node: Node | null, selector: string, root: HTMLElement): HTMLElement | null {
  const el = node && (node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement);
  const found = el?.closest<HTMLElement>(selector) ?? null;
  return found && root.contains(found) ? found : null;
}

/** Where the selection is on screen; a bare caret on an empty line has no box of its own. */
function selectionRect(range: Range): DOMRect | null {
  const r = range.getBoundingClientRect();
  if (r.width || r.height) return r;
  const first = range.getClientRects()[0];
  if (first) return first;
  const n = range.startContainer;
  const el = n.nodeType === Node.ELEMENT_NODE ? (n as HTMLElement) : n.parentElement;
  return el?.getBoundingClientRect() ?? null;
}

/**
 * Bold, italic, underline, lists, indent and links for a RichEditor, from a toolbar that
 * floats over selected text (as in Linear) or the keyboard. In a list, Tab and Shift+Tab nest and un-nest the item, and typing "- "
 * or "1. " at the start of a line begins a list.
 */
export function FormatToolbar({ editor, onChange }: Props) {
  const [active, setActive] = useState<Active>({});
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState('');
  // The selection's box on screen; the bubble shows while there is one.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  // While the mouse is still selecting, the bubble waits for the button to come up.
  const selecting = useRef(false);
  const linkOpenRef = useRef(false);
  linkOpenRef.current = linkOpen;

  const refresh = useCallback(() => {
    if (linkOpenRef.current) return;
    const el = editor.current?.element();
    const sel = el && selectionIn(el);
    if (!el || !sel) {
      setAnchor(null);
      return setActive({});
    }
    setAnchor(!sel.isCollapsed && !selecting.current ? selectionRect(sel.getRangeAt(0)) : null);
    const state = (c: string) => {
      try {
        return document.queryCommandState(c);
      } catch {
        return false;
      }
    };
    const link = !!closestIn(sel.anchorNode, 'a[href]', el);
    setActive({
      bold: state('bold'),
      italic: state('italic'),
      // A link's own underline isn't underlining.
      underline: !link && state('underline'),
      bullets: state('insertUnorderedList'),
      numbers: state('insertOrderedList'),
      link,
    });
  }, [editor]);

  const changed = useCallback(() => {
    const el = editor.current?.element();
    if (el) onChange(el.innerHTML);
    refresh();
  }, [editor, onChange, refresh]);

  const openLink = useCallback(() => {
    const el = editor.current?.element();
    if (!el) return;
    const sel = selectionIn(el);
    if (!sel) el.focus();
    const range = selectionIn(el)?.getRangeAt(0);
    savedRange.current = range ? range.cloneRange() : null;
    setAnchor(range ? selectionRect(range) : el.getBoundingClientRect());
    setLinkHref(closestIn(sel?.anchorNode ?? null, 'a[href]', el)?.getAttribute('href') ?? '');
    setLinkOpen(true);
  }, [editor]);

  const run = useCallback(
    (cmd: FormatCommand) => {
      const el = editor.current?.element();
      if (!el) return;
      if (cmd === 'link') return openLink();
      if (!selectionIn(el)) el.focus();
      const sel = selectionIn(el);
      if ((cmd === 'bullets' || cmd === 'numbers') && sel) {
        // A list can't sit inside a <p>, but the browser puts it there; make the lines divs first.
        const range = sel.getRangeAt(0);
        const paragraph = (n: Node) => closestIn(n, 'p', el) && !closestIn(n, 'li', el);
        if (paragraph(range.startContainer) || paragraph(range.endContainer)) format('formatBlock', 'div');
      }
      format(EXEC[cmd]!);
      changed();
    },
    [editor, openLink, changed],
  );

  /** Back to the message, with the selection the link field was opened on. */
  const closeLink = () => {
    linkOpenRef.current = false;
    setLinkOpen(false);
    const el = editor.current?.element();
    if (!el) return null;
    el.focus();
    const sel = window.getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    return el;
  };

  useCommand('escape', () => void closeLink(), linkOpen);

  const applyLink = (input: string) => {
    const el = closeLink();
    if (!el) return;
    const sel = window.getSelection();
    const url = normaliseUrl(input);
    const existing = closestIn(sel?.anchorNode ?? null, 'a[href]', el);
    if (existing && sel?.isCollapsed) {
      // Caret inside a link: change or remove the whole link.
      const range = document.createRange();
      range.selectNodeContents(existing);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (!url) {
      if (existing) format('unlink');
    } else if (sel && sel.isCollapsed) {
      const text = input.trim().replace(/^mailto:/i, '');
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      format('insertHTML', `<a href="${esc(url)}">${esc(text)}</a>&nbsp;`);
    } else {
      format('createLink', url);
    }
    changed();
  };

  // Keys in the editor itself.
  useEffect(() => {
    const el = editor.current?.element();
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const cmd = formatForKey(e, isMac);
      if (cmd) {
        e.preventDefault();
        e.stopPropagation();
        run(cmd);
        return;
      }
      const sel = selectionIn(el);
      if (!sel) return;
      // Tab nests a list item and Shift+Tab lifts it; elsewhere Tab moves focus as usual.
      if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey && closestIn(sel.anchorNode, 'li', el)) {
        e.preventDefault();
        run(e.shiftKey ? 'outdent' : 'indent');
        return;
      }
      // "- " or "1. " typed at the start of a line begins a list.
      if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey && sel.isCollapsed && !closestIn(sel.anchorNode, 'li', el)) {
        const caret = sel.getRangeAt(0);
        const block = closestIn(caret.startContainer, 'div, p, blockquote', el) ?? el;
        const before = document.createRange();
        before.setStart(block, 0);
        before.setEnd(caret.startContainer, caret.startOffset);
        const list = listForMarker(before.toString());
        if (!list) return;
        e.preventDefault();
        sel.removeAllRanges();
        sel.addRange(before);
        format('delete');
        run(list);
      }
    };
    const onSelection = () => refresh();
    const onDown = () => {
      selecting.current = true;
      setAnchor(null);
    };
    const onUp = () => {
      if (!selecting.current) return;
      selecting.current = false;
      // After the click's own selection change has landed.
      setTimeout(refresh, 0);
    };
    el.addEventListener('keydown', onKey);
    el.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    document.addEventListener('selectionchange', onSelection);
    // The bubble stays with the text as the draft scrolls, and goes when the window resizes.
    window.addEventListener('scroll', onSelection, true);
    window.addEventListener('resize', onSelection);
    return () => {
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      document.removeEventListener('selectionchange', onSelection);
      window.removeEventListener('scroll', onSelection, true);
      window.removeEventListener('resize', onSelection);
    };
  }, [editor, run, refresh]);

  // Above the selection, centred on it; below when there's no room above.
  useLayoutEffect(() => {
    const node = bubble.current;
    if (!node || !anchor) return;
    const { width, height } = node.getBoundingClientRect();
    const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - width / 2), window.innerWidth - width - 8);
    let top = anchor.top - height - 8;
    if (top < 8) top = anchor.bottom + 8;
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  }, [anchor, linkOpen]);

  if (!anchor) return null;
  return createPortal(
    <div ref={bubble} className="format-bubble" style={{ left: -9999, top: -9999 }}>
      {linkOpen ? (
        <form
          className="format-bubble-link"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink(new FormData(e.currentTarget).get('url')?.toString() ?? '');
          }}
        >
          <Link size={14} />
          <input name="url" autoFocus placeholder="Paste or type a link, then Enter" aria-label="Link address" defaultValue={linkHref} onBlur={() => {
              // Clicked away: leave the link as it was, and focus where it went.
              if (!linkOpenRef.current) return;
              linkOpenRef.current = false;
              setLinkOpen(false);
              setAnchor(null);
            }} />
        </form>
      ) : (
        // Mouse down would take focus, and the selection, from the message.
        <div role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
          {BUTTONS.map(({ cmd, label, icon: Icon, gapBefore }) => (
            <span key={cmd} style={{ display: 'contents' }}>
              {gapBefore && <span className="toolbar-sep" />}
              <button
                type="button"
                tabIndex={-1}
                aria-label={label}
                title={`${label} (${keyLabel(FORMAT_KEYS[cmd])})`}
                aria-pressed={cmd in active ? !!active[cmd] : undefined}
                className={active[cmd] ? 'active' : undefined}
                onClick={() => run(cmd)}
              >
                <Icon size={15} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
