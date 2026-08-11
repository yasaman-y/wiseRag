import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/ui/ThemeProvider";
import { LeftNav } from "./LeftNav";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <div className="app-shell">
        <LeftNav />
        <main className="app-main">{children}</main>
      </div>
    </ThemeProvider>
  );
}
