"use client";

import { BookOpen, CircleHelp, Home, Library, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

const items = [
  { href: "/", label: "Home", icon: Home },
  { href: "/create", label: "Create", icon: Plus },
  { href: "/library", label: "Library", icon: Library },
  { href: "/help", label: "Help", icon: CircleHelp },
  { href: "/about", label: "About", icon: BookOpen },
];

function isActive(pathname: string, href: string) {
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function LeftNav() {
  const pathname = usePathname();

  return (
    <>
      {/* Desktop / large tablet: left rail */}
      <aside className="left-nav-rail sticky top-0 z-30 hidden h-dvh w-[var(--nav-width)] flex-col items-center gap-5 border-r border-[var(--left-nav-border)] py-6 pe-1 ps-2 lg:flex">
        <Link
          href="/"
          className="neu-raised-sm flex h-12 w-12 items-center justify-center rounded-full font-display text-lg font-bold text-[var(--neu-accent)] xl:h-14 xl:w-14"
          aria-label="Wise home"
        >
          W
        </Link>

        <nav
          className="neu-raised flex flex-1 flex-col items-center gap-3 px-2 py-4"
          aria-label="Primary"
        >
          {items.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-label={label}
                aria-current={active ? "page" : undefined}
                title={label}
                className={`flex h-12 w-12 items-center justify-center rounded-full transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--neu-accent)] ${
                  active
                    ? "neu-accent"
                    : "text-[var(--neu-muted)] hover:text-[var(--neu-accent)]"
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={1.75} />
              </Link>
            );
          })}
        </nav>

        <ThemeToggle className="mt-auto" />
      </aside>

      {/* Phone / iPad portrait: bottom bar */}
      <nav
        className="bottom-nav fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-around gap-0.5 border-t border-[var(--bottom-nav-border)] bg-[var(--neu-bg)]/95 px-1.5 pt-2 shadow-[var(--bottom-nav-shadow)] backdrop-blur-md lg:hidden"
        aria-label="Primary"
      >
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 py-2 text-[10px] transition-all sm:text-xs ${
                active ? "neu-accent" : "text-[var(--neu-muted)]"
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{label}</span>
            </Link>
          );
        })}
        <div className="flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center">
          <ThemeToggle compact />
        </div>
      </nav>
    </>
  );
}
