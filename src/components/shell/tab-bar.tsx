"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck, Boxes, CalendarDays, ClipboardList, LayoutDashboard, Menu, MessageSquare, Truck, UserRound, Users } from "lucide-react";

/** Barre d'onglets en bas de l'écran sur téléphone : les écrans du quotidien à portée de pouce. */
const TABS = [
  { href: "/", label: "Accueil", icon: LayoutDashboard, match: (p: string) => p === "/" },
  { href: "/stocks", label: "Stock", icon: Boxes, match: (p: string) => p.startsWith("/stocks") && !p.startsWith("/stocks/inventaires") },
  { href: "/stocks/inventaires", label: "Inventaire", icon: ClipboardList, match: (p: string) => p.startsWith("/stocks/inventaires") },
  { href: "/achats/commandes", label: "Commandes", icon: Truck, match: (p: string) => p.startsWith("/achats") || p.startsWith("/fournisseurs") },
  { href: "/haccp", label: "HACCP", icon: ShieldCheck, match: (p: string) => p.startsWith("/haccp") },
];

/** Compte « Employé » : les écrans de l'espace salarié. */
const STAFF_TABS = [
  { href: "/moi", label: "Planning", icon: CalendarDays, match: (p: string) => p === "/moi" },
  { href: "/moi/equipe", label: "Équipe", icon: Users, match: (p: string) => p.startsWith("/moi/equipe") },
  { href: "/messages", label: "Messages", icon: MessageSquare, match: (p: string) => p.startsWith("/messages") },
  { href: "/haccp", label: "HACCP", icon: ShieldCheck, match: (p: string) => p.startsWith("/haccp") },
  { href: "/moi/profil", label: "Profil", icon: UserRound, match: (p: string) => p.startsWith("/moi/profil") || p.startsWith("/profil") },
];

export function TabBar({ limited = false, unread = 0 }: { limited?: boolean; unread?: number }) {
  const path = usePathname();
  const tabs = limited ? STAFF_TABS : TABS;
  const item = "flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium touch-manipulation";
  return (
    <nav aria-label="Raccourcis" className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      {tabs.map((t) => {
        const active = t.match(path);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={`${item} relative ${active ? "text-accent" : "text-muted"}`}>
            <t.icon className="h-5 w-5" aria-hidden />{t.label}
            {t.href === "/messages" && unread > 0 && <span className="absolute right-[calc(50%-1.25rem)] top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white" aria-label={`${unread} non lu(s)`}>{unread}</span>}
          </Link>
        );
      })}
      <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`}><Menu className="h-5 w-5" aria-hidden />Menu</label>
    </nav>
  );
}
