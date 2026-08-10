"use client";

import type { ReactNode } from "react";

type SpinnerSize = "sm" | "md" | "lg";

const SIZE: Record<SpinnerSize, string> = {
  sm: "h-4 w-4 border-2",
  md: "h-6 w-6 border-2",
  lg: "h-9 w-9 border-[3px]",
};

export function LoadingSpinner({
  size = "md",
  className = "",
  label,
}: {
  size?: SpinnerSize;
  className?: string;
  /** Accessible name for screen readers */
  label?: string;
}) {
  return (
    <span
      role="status"
      aria-live="polite"
      aria-label={label || "Loading"}
      className={`inline-flex items-center justify-center ${className}`}
    >
      <span
        className={`${SIZE[size]} animate-spin rounded-full border-[var(--neu-accent-soft)] border-t-[var(--neu-accent)]`}
      />
      <span className="sr-only">{label || "Loading"}</span>
    </span>
  );
}

export function LoadingBlock({
  label = "Loading…",
  className = "",
  children,
}: {
  label?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={`flex min-h-[120px] flex-col items-center justify-center gap-3 px-4 py-8 text-center ${className}`}
    >
      <LoadingSpinner size="lg" label={label} />
      <p className="text-sm text-[var(--neu-muted)]">{children || label}</p>
    </div>
  );
}

/** Chat-style typing indicator (three bouncing dots) */
export function TypingDots({ label = "Thinking" }: { label?: string }) {
  return (
    <div
      className="neu-raised-sm inline-flex max-w-[85%] items-center gap-2 rounded-[18px] px-4 py-3"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <span className="flex items-center gap-1" aria-hidden>
        <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[var(--neu-accent)]" />
        <span className="typing-dot typing-dot-delay-1 h-1.5 w-1.5 rounded-full bg-[var(--neu-accent)]" />
        <span className="typing-dot typing-dot-delay-2 h-1.5 w-1.5 rounded-full bg-[var(--neu-accent)]" />
      </span>
      <span className="text-xs text-[var(--neu-muted)]">{label}…</span>
    </div>
  );
}
