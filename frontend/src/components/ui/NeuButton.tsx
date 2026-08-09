"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "raised" | "accent" | "ghost" | "icon";

interface NeuButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  children: ReactNode;
}

export function NeuButton({
  variant = "raised",
  className = "",
  children,
  ...props
}: NeuButtonProps) {
  const base =
    "inline-flex min-h-11 items-center justify-center gap-2 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--neu-accent)] active:scale-[0.98] touch-manipulation";

  const variants: Record<Variant, string> = {
    raised:
      "neu-raised neu-pill px-5 py-3 text-[var(--neu-text)] sm:px-6 hover:brightness-[1.02]",
    accent:
      "neu-accent neu-pill px-5 py-3 font-medium sm:px-6 hover:brightness-105",
    ghost:
      "neu-inset-sm neu-pill px-5 py-2.5 text-[var(--neu-muted)] hover:text-[var(--neu-text)]",
    icon:
      "neu-raised-sm h-11 w-11 min-h-11 rounded-full text-[var(--neu-text)] sm:h-12 sm:w-12 hover:text-[var(--neu-accent)]",
  };

  return (
    <button className={`${base} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}
