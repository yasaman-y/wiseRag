import type { ReactNode } from "react";

interface BadgeProps {
  children: ReactNode;
  tone?: "accent" | "warn" | "muted" | "danger";
}

export function Badge({ children, tone = "accent" }: BadgeProps) {
  const tones = {
    accent: "bg-[var(--neu-accent-soft)] text-[var(--neu-accent-strong)]",
    warn: "bg-[#f3e6d2] text-[var(--neu-warn)]",
    muted: "bg-[var(--neu-bg-deep)] text-[var(--neu-muted)]",
    danger: "bg-[#f5e0e0] text-[var(--neu-danger)]",
  };

  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
