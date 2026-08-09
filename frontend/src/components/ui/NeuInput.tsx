"use client";

import type { InputHTMLAttributes } from "react";

interface NeuInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
}

export function NeuInput({ label, hint, className = "", id, ...props }: NeuInputProps) {
  const inputId = id ?? label?.toLowerCase().replace(/\s+/g, "-");

  return (
    <label className="flex w-full flex-col gap-2">
      {label ? (
        <span className="px-1 text-sm font-medium text-[var(--neu-muted)]">
          {label}
        </span>
      ) : null}
      <input
        id={inputId}
        className={`neu-inset neu-pill w-full min-h-11 border-0 bg-transparent px-4 py-3 text-base text-[var(--neu-text)] outline-none placeholder:text-[var(--neu-muted)]/70 sm:px-5 sm:py-3.5 ${className}`}
        {...props}
      />
      {hint ? (
        <span className="px-1 text-xs text-[var(--neu-muted)]">{hint}</span>
      ) : null}
    </label>
  );
}
