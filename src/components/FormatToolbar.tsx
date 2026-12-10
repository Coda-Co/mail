import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Bold, IndentDecrease, IndentIncrease, Italic, Link, List, ListOrdered, Underline } from 'lucide-react';
import { format, type RichEditorHandle } from './RichEditor';
import { Popover } from './ui';
import { FORMAT_KEYS, formatForKey, listForMarker, normaliseUrl, type FormatCommand } from '../lib/formatting';
import { isMac, keyLabel } from '../lib/platform';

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

/**
 * Bold, italic, underline, lists, indent and links for a RichEditor, from the toolbar or
 * the keyboard. In a list, Tab and Shift+Tab nest and un-nest the item, and typing "- "
 * or "1. " at the start of a line begins a list.
 */
export function FormatToolbar({ editor, onChange }: Props) {
  const [active, setActive] = useState<Active>({});
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState('');
  const linkButton = useRef<HTMLButtonElement>(null);
  const savedRange = useRef<Range | null>(null);

  const refresh = useCallback(() => {
    const el = editor.current?.element();
    const sel = el && selectionIn(el);
    if (!el || !sel) return setActive({});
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
    savedRange.current = sel ? sel.getRangeAt(0).cloneRange() : null;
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

  const applyLink = (input: string) => {
    setLinkOpen(false);
    const el = editor.current?.element();
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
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
    el.addEventListener('keydown', onKey);
    document.addEventListener('selectionchange', onSelection);
    return () => {
      el.removeEventListener('keydown', onKey);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, [editor, run, refresh]);

  return (
    <>
      {/* Mouse down would take focus, and the selection, from the message. */}
      <div className="editor-toolbar compose-toolbar" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
        {BUTTONS.map(({ cmd, label, icon: Icon, gapBefore }) => (
          <span key={cmd} style={{ display: 'contents' }}>
            {gapBefore && <span className="toolbar-sep" />}
            <button
              ref={cmd === 'link' ? linkButton : undefined}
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
      {linkOpen && linkButton.current && (
        <Popover anchor={linkButton.current} onClose={() => setLinkOpen(false)} width={300}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              applyLink(new FormData(e.currentTarget).get('url')?.toString() ?? '');
            }}
          >
            <input name="url" className="menu-input" autoFocus placeholder="Paste or type a link" aria-label="Link address" defaultValue={linkHref} />
            {linkHref && <div className="hint">Clear it and press Enter to remove the link.</div>}
          </form>
        </Popover>
      )}
    </>
  );
}
