import type { ReactNode } from "react";

interface NeuCardProps {
  children: ReactNode;
  className?: string;
  inset?: boolean;
}

export function NeuCard({ children, className = "", inset = false }: NeuCardProps) {
  return (
    <div className={`${inset ? "neu-inset" : "neu-raised"} p-4 sm:p-6 ${className}`}>
      {children}
    </div>
  );
}
