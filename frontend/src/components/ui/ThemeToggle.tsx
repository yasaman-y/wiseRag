"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/ui/ThemeProvider";

type ThemeToggleProps = {
  className?: string;
  compact?: boolean;
};

export function ThemeToggle({ className = "", compact = false }: ThemeToggleProps) {
  const { theme, toggleTheme, ready } = useTheme();
  const isDark = theme === "dark";
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={label}
        title={label}
        className={`flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 py-2 text-[10px] text-[var(--neu-muted)] transition-all sm:text-xs ${className}`}
      >
        {ready && isDark ? (
          <Sun className="h-5 w-5 shrink-0" strokeWidth={1.75} />
        ) : (
          <Moon className="h-5 w-5 shrink-0" strokeWidth={1.75} />
        )}
        <span className="truncate">Theme</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={`neu-raised-sm flex h-12 w-12 items-center justify-center rounded-full text-[var(--neu-muted)] transition-all duration-200 hover:text-[var(--neu-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--neu-accent)] ${className}`}
    >
      {ready && isDark ? (
        <Sun className="h-5 w-5" strokeWidth={1.75} />
      ) : (
        <Moon className="h-5 w-5" strokeWidth={1.75} />
      )}
    </button>
  );
}
