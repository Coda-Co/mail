import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { useCommand } from '../lib/commands';
import { keyLabel } from '../lib/platform';
import { Menu, type Anchor } from './ui';

/** An optional picker, outside the box on its left, for what the text is matched against. */
export interface FieldPicker<F extends string> {
  labels: Record<F, string>;
  value: F;
  onChange: (f: F) => void;
}

/**
 * The search box for views that filter as you type (People, Calendar). It sits
 * on the canvas at the top of the view, with any filters (children) beside it.
 * Ctrl/Cmd+E focuses it; Escape clears it (and any filters, via onClear).
 */
export function TopSearch<F extends string>({
  value,
  onChange,
  placeholder,
  field,
  active = !!value,
  onClear = () => onChange(''),
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  field?: FieldPicker<F>;
  /** Whether there's anything to clear; defaults to having text. */
  active?: boolean;
  onClear?: () => void;
  /** Filters shown beside the box. */
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<Anchor | null>(null);

  useCommand('search', () => {
    input.current?.focus();
    input.current?.select();
  });
  useCommand('escape', () => {
    if (!active && document.activeElement !== input.current) return false;
    onClear();
    input.current?.blur();
  });

  const box = (
    <div className="search-box quiet">
      <Search size={15} />
      <input ref={input} aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {active ? (
        <button
          type="button"
          className="clear-search"
          aria-label="Clear search"
          onClick={() => {
            onClear();
            input.current?.focus();
          }}
        >
          <X size={15} />
        </button>
      ) : (
        <span className="kbd-hint">{keyLabel('Mod+E')}</span>
      )}
      {field && menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={(Object.keys(field.labels) as F[]).map((f) => ({
            label: field.labels[f],
            checked: field.value === f,
            onSelect: () => {
              field.onChange(f);
              setTimeout(() => input.current?.focus(), 0);
            },
          }))}
        />
      )}
    </div>
  );
  return (
    <div className="view-search">
      {field ? (
        <div className="search-row quiet">
          <button type="button" className="search-scope" aria-haspopup="menu" aria-label={`Search in: ${field.labels[field.value]}`} title={`Search in: ${field.labels[field.value]}`} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
            <span className="label">{field.labels[field.value]}</span>
            <ChevronDown size={14} />
          </button>
          {box}
        </div>
      ) : (
        box
      )}
      {children}
    </div>
  );
}
