"use client";

interface ProgressBarProps {
  percent: number;
  label?: string;
  detail?: string;
  className?: string;
}

export function ProgressBar({
  percent,
  label,
  detail,
  className = "",
}: ProgressBarProps) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));

  return (
    <div className={`w-full ${className}`}>
      <div className="mb-2 flex items-center justify-between gap-3 text-xs sm:text-sm">
        <span className="font-medium text-[var(--neu-text)]">
          {label ?? "Processing"}
        </span>
        <span className="tabular-nums text-[var(--neu-accent)]">{value}%</span>
      </div>
      <div
        className="neu-inset-sm h-3 overflow-hidden rounded-full"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label ?? "Progress"}
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-[var(--neu-accent)] to-[var(--neu-accent-strong)] transition-[width] duration-500 ease-out"
          style={{
            width: `${value}%`,
            boxShadow: "var(--shadow-accent)",
          }}
        />
      </div>
      {detail ? (
        <p className="mt-2 text-[11px] text-[var(--neu-muted)] sm:text-xs">
          {detail}
        </p>
      ) : null}
    </div>
  );
}
