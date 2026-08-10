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
  /** Hug content instead of stretching full width */
  compact?: boolean;
  /** Put label to the left of the control (same row) */
  inlineLabel?: boolean;
  /** Show option label + description on one line */
  singleLine?: boolean;
  className?: string;
}

export function NeuSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  compact = false,
  inlineLabel = false,
  singleLine = false,
  className = "",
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

  const selectedText =
    selected?.description && (singleLine || compact)
      ? `${selected.label} · ${selected.description}`
      : selected?.label;

  return (
    <div
      className={`relative ${
        inlineLabel
          ? "flex w-fit max-w-full flex-row items-center gap-3"
          : `flex flex-col gap-1.5 ${compact ? "w-fit max-w-full" : "w-full"}`
      } ${className}`}
      ref={rootRef}
    >
      {label ? (
        <span
          className={`shrink-0 font-medium text-[var(--neu-muted)] ${
            inlineLabel
              ? "mr-0.5 text-sm"
              : compact
                ? "text-sm"
                : "px-1 text-sm"
          }`}
        >
          {label}
        </span>
      ) : null}
      <div className={`relative ${compact || inlineLabel ? "w-fit max-w-full" : "w-full"}`}>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((v) => !v)}
          className={`neu-raised neu-pill flex items-center justify-between gap-2 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--neu-accent)] ${
            compact || inlineLabel
              ? "min-h-9 w-fit max-w-[min(100%,22rem)] px-3.5 py-2"
              : "min-h-11 w-full gap-3 px-4 py-3 sm:px-5 sm:py-3.5"
          }`}
        >
          {singleLine || compact || inlineLabel ? (
            <span className="min-w-0 truncate text-sm font-medium">
              {selectedText}
            </span>
          ) : (
            <span className="min-w-0">
              <span className="block truncate font-medium">
                {selected?.label}
              </span>
              {selected?.description ? (
                <span className="mt-0.5 block truncate text-xs text-[var(--neu-muted)]">
                  {selected.description}
                </span>
              ) : null}
            </span>
          )}
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--neu-muted)] transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>

        {open ? (
          <ul
            id={listId}
            role="listbox"
            className={`neu-raised absolute top-[calc(100%+0.4rem)] z-30 max-h-[min(16rem,50dvh)] overflow-auto p-1.5 ${
              compact || inlineLabel
                ? "min-w-full w-max max-w-[min(100vw-2rem,22rem)]"
                : "w-full"
            }`}
          >
            {options.map((option) => {
              const active = option.value === value;
              const line =
                option.description && (singleLine || compact || inlineLabel)
                  ? `${option.label} · ${option.description}`
                  : option.label;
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
                    className={`flex w-full rounded-[12px] text-left transition-colors ${
                      compact || inlineLabel || singleLine
                        ? "px-3 py-2"
                        : "flex-col px-4 py-3"
                    } ${
                      active
                        ? "bg-[var(--neu-accent)] text-white"
                        : "hover:bg-[var(--neu-accent-soft)]/60"
                    }`}
                  >
                    {singleLine || compact || inlineLabel ? (
                      <span className="truncate text-sm font-medium">{line}</span>
                    ) : (
                      <>
                        <span className="font-medium">{option.label}</span>
                        {option.description ? (
                          <span
                            className={`mt-0.5 text-xs ${
                              active ? "text-white/85" : "text-[var(--neu-muted)]"
                            }`}
                          >
                            {option.description}
                          </span>
                        ) : null}
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
