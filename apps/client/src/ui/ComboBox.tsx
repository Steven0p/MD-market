import { useEffect, useId, useRef, useState } from 'react';
import { normalize } from '../lib/format.ts';
import { cx, TextInput } from './kit.tsx';

/** A text field with suggestions: an existing value can be picked, and anything else can be typed. */
export function ComboBox({
  value,
  onChange,
  options,
  label,
  placeholder,
  maxLength,
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  label: string;
  placeholder?: string;
  maxLength?: number;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Everything is listed until something is typed: a field already filled in can be changed.
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLUListElement>(null);

  const q = normalize(value);
  const shown = typed ? options.filter((o) => normalize(o).includes(q)) : options;
  const expanded = open && shown.length > 0;

  useEffect(() => {
    if (expanded) void list.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);
  useEffect(() => {
    if (active >= 0) void list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const show = () => {
    setOpen(true);
    setTyped(false);
    setActive(-1);
  };
  const choose = (option: string) => {
    onChange(option);
    setOpen(false);
  };

  return (
    <div className="relative">
      <TextInput
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-activedescendant={expanded && active >= 0 ? `${id}-${active}` : undefined}
        autoComplete="off"
        placeholder={placeholder}
        maxLength={maxLength}
        value={value}
        onFocus={show}
        onClick={() => !open && show()}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setTyped(true);
          setActive(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!expanded) return show();
            const n = shown.length;
            setActive(e.key === 'ArrowDown' ? (active + 1) % n : (Math.max(active, 0) - 1 + n) % n);
          } else if (expanded && e.key === 'Enter') {
            // Closes the list; the next Enter is the form's.
            e.preventDefault();
            const option = shown[active];
            if (option === undefined) setOpen(false);
            else choose(option);
          } else if (expanded && e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {expanded && (
        <ul
          ref={list}
          id={id}
          role="listbox"
          aria-label={label}
          className="absolute inset-x-0 top-full z-10 mt-1 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
          // The field keeps the focus.
          onMouseDown={(e) => e.preventDefault()}
        >
          {shown.map((option, i) => (
            <li
              key={option}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className={cx('cursor-pointer break-words px-3 py-2.5', i === active ? 'bg-brand-50 text-brand-700' : 'hover:bg-slate-100')}
              onClick={(e) => {
                e.preventDefault(); // inside a <label>: a click would go to the field and open the list again
                choose(option);
              }}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
