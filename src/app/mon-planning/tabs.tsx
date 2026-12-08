"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, FileText, Wallet } from "lucide-react";
import { cn } from "@/components/ui/cn";

const TABS = [
  { href: "/mon-planning", label: "Planning", icon: CalendarDays },
  { href: "/mon-planning/documents", label: "Documents", icon: FileText },
  // v0.265 : demande d'acompte sur salaire.
  { href: "/mon-planning/acompte", label: "Acompte", icon: Wallet },
] as const;

/** Barre du bas de l'application salarié : Planning, Documents et Acompte (v0.236, v0.265). */
export function MyAppTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Application salarié" className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="mx-auto flex max-w-xl">
        {TABS.map((t) => {
          const active = t.href === "/mon-planning" ? path === t.href : path.startsWith(t.href);
          const I = t.icon;
          return (
            <li key={t.href} className="flex-1">
              <Link href={t.href} aria-current={active ? "page" : undefined}
                className={cn("flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold", active ? "text-accent" : "text-muted hover:text-fg")}>
                <I className="h-5 w-5" aria-hidden />{t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
