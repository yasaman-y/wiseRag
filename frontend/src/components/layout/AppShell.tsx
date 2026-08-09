import type { ReactNode } from "react";
import { LeftNav } from "./LeftNav";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell">
      <LeftNav />
      <main className="app-main">{children}</main>
    </div>
  );
}
