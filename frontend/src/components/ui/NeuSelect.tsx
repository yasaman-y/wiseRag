"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

interface NeuSelectProps<T extends string> {
  label?: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
}

export function NeuSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: NeuSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  return (
    <div className="relative flex w-full flex-col gap-2" ref={rootRef}>
      {label ? (
        <span className="px-1 text-sm font-medium text-[var(--neu-muted)]">
          {label}
        </span>
      ) : null}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className="neu-raised neu-pill flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--neu-accent)] sm:px-5 sm:py-3.5"
      >
        <span>
          <span className="block font-medium">{selected?.label}</span>
          {selected?.description ? (
            <span className="mt-0.5 block text-xs text-[var(--neu-muted)]">
              {selected.description}
            </span>
          ) : null}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--neu-muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="neu-raised absolute top-[calc(100%+0.5rem)] z-30 max-h-[min(16rem,50dvh)] w-full overflow-auto p-2"
        >
          {options.map((option) => {
            const active = option.value === value;
            return (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className={`flex w-full flex-col rounded-[14px] px-4 py-3 text-left transition-colors ${
                    active
                      ? "bg-[var(--neu-accent)] text-white"
                      : "hover:bg-[var(--neu-accent-soft)]/60"
                  }`}
                >
                  <span className="font-medium">{option.label}</span>
                  {option.description ? (
                    <span
                      className={`mt-0.5 text-xs ${active ? "text-white/85" : "text-[var(--neu-muted)]"}`}
                    >
                      {option.description}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
