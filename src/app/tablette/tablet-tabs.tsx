"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardList, History, Home, LayoutGrid } from "lucide-react";
import { cn } from "@/components/ui/cn";

const TABS = [
  { href: "/haccp", label: "Accueil", icon: Home, exact: true },
  { href: "/haccp/historique", label: "Historique", icon: History },
  { href: "/haccp/suivi", label: "Suivi", icon: ClipboardList },
  { href: "/haccp/parametres", label: "Plus", icon: LayoutGrid },
] as const;

/** Onglets du bas de la tablette HACCP : les seuls chemins de navigation, à portée de pouce. */
export function TabletTabs() {
  const path = usePathname();
  // Un module ouvert depuis l'accueil (relevés, nettoyage…) garde l'onglet Accueil actif.
  const active =
    TABS.find((t) => !("exact" in t) && (path === t.href || path.startsWith(`${t.href}/`)))?.href ?? "/haccp";
  return (
    <nav
      aria-label="Navigation de la tablette"
      data-tablet-tabs
      // Clavier ouvert sur un téléphone couché : il reste 150 px, les onglets en prenaient la moitié.
      className="print:hidden [@media(max-height:300px)]:hidden fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto grid max-w-3xl grid-cols-4">
        {TABS.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={active === t.href ? "page" : undefined}
              className={cn(
                "flex h-16 flex-col items-center justify-center gap-1 text-tab font-medium touch-manipulation [@media(max-height:480px)]:h-12 [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:gap-2",
                active === t.href ? "text-accent" : "text-muted hover:text-fg",
              )}
            >
              <t.icon className="h-6 w-6" aria-hidden />
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
