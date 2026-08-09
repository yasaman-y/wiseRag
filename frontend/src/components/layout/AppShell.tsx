import type { ReactNode } from "react";
import { RightNav } from "./RightNav";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell">
      <main className="app-main">{children}</main>
      <RightNav />
    </div>
  );
}
