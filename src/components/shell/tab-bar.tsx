"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Boxes, ClipboardList, LayoutDashboard, Menu, Truck } from "lucide-react";

/** Barre d'onglets en bas de l'écran sur téléphone : les écrans du quotidien à portée de pouce. */
const TABS = [
  { href: "/", label: "Accueil", icon: LayoutDashboard, match: (p: string) => p === "/" },
  { href: "/stocks", label: "Stock", icon: Boxes, match: (p: string) => p.startsWith("/stocks") && !p.startsWith("/stocks/inventaires") },
  { href: "/stocks/inventaires", label: "Inventaire", icon: ClipboardList, match: (p: string) => p.startsWith("/stocks/inventaires") },
  { href: "/achats/commandes", label: "Commandes", icon: Truck, match: (p: string) => p.startsWith("/achats") || p.startsWith("/fournisseurs") },
];

export function TabBar() {
  const path = usePathname();
  const item = "flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium touch-manipulation";
  return (
    <nav aria-label="Raccourcis" className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      {TABS.map((t) => {
        const active = t.match(path);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={`${item} ${active ? "text-accent" : "text-muted"}`}>
            <t.icon className="h-5 w-5" aria-hidden />{t.label}
          </Link>
        );
      })}
      <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`}><Menu className="h-5 w-5" aria-hidden />Menu</label>
    </nav>
  );
}
