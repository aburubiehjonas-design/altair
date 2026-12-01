"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck, Boxes, CalendarDays, ClipboardCheck, ClipboardList, LayoutDashboard, ListChecks, Menu, MessageSquare, Thermometer, Timer, Truck, UserRound, Users, Wrench } from "lucide-react";

/** Barre d'onglets en bas de l'écran sur téléphone : les écrans du quotidien à portée de pouce. */
const TABS = [
  { href: "/", label: "Accueil", icon: LayoutDashboard, match: (p: string) => p === "/" },
  { href: "/stocks", label: "Stock", icon: Boxes, match: (p: string) => p.startsWith("/stocks") && !p.startsWith("/stocks/inventaires") },
  { href: "/stocks/inventaires", label: "Inventaire", icon: ClipboardList, match: (p: string) => p.startsWith("/stocks/inventaires") },
  { href: "/achats/commandes", label: "Commandes", icon: Truck, match: (p: string) => p.startsWith("/achats") || p.startsWith("/fournisseurs") },
  { href: "/haccp", label: "HACCP", icon: ShieldCheck, match: (p: string) => p.startsWith("/haccp") },
];

/** Compte « Employé » : l'application salarié (planning, pointage, échanges, messages, profil) ; l'HACCP et l'équipe sont dans le menu. */
const STAFF_TABS = [
  { href: "/moi", label: "Planning", icon: CalendarDays, match: (p: string) => p === "/moi" },
  { href: "/moi/pointer", label: "Pointer", icon: Timer, match: (p: string) => p.startsWith("/moi/pointer") },
  { href: "/service", label: "Service", icon: ClipboardCheck, match: (p: string) => p.startsWith("/service") },
  { href: "/messages", label: "Messages", icon: MessageSquare, match: (p: string) => p.startsWith("/messages") },
  { href: "/moi/profil", label: "Profil", icon: UserRound, match: (p: string) => p.startsWith("/moi/profil") || p.startsWith("/profil") },
];

/** Compte « Cuisine » : l'HACCP, les tâches, les pannes et la borne de pointage (le compte reste dans l'en-tête). */
const KITCHEN_TABS = [
  { href: "/haccp", label: "HACCP", icon: ShieldCheck, match: (p: string) => p.startsWith("/haccp") && !p.startsWith("/haccp/releves") },
  { href: "/haccp/releves", label: "Relevés", icon: Thermometer, match: (p: string) => p.startsWith("/haccp/releves") },
  { href: "/service", label: "Service", icon: ClipboardCheck, match: (p: string) => p.startsWith("/service") || p.startsWith("/taches") },
  { href: "/maintenance/panne", label: "Panne", icon: Wrench, match: (p: string) => p.startsWith("/maintenance") },
  { href: "/pointeuse/borne", label: "Pointer", icon: Timer, match: (p: string) => p.startsWith("/pointeuse") },
];

export function TabBar({ limited = false, haccpOnly = false, unread = 0 }: { limited?: boolean; haccpOnly?: boolean; unread?: number }) {
  const path = usePathname();
  const tabs = haccpOnly ? KITCHEN_TABS : limited ? STAFF_TABS : TABS;
  const item = "flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold touch-manipulation";
  return (
    <nav aria-label="Raccourcis" className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] backdrop-blur-xl lg:hidden">
      {tabs.map((t) => {
        const active = t.match(path);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={`${item} relative ${active ? "text-accent" : "text-muted"}`}>
            <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${active ? "bg-accent-soft" : ""}`}><t.icon className="h-5 w-5" aria-hidden /></span>{t.label}
            {t.href === "/messages" && unread > 0 && <span className="absolute right-[calc(50%-1.25rem)] top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white" aria-label={`${unread} non lu(s)`}>{unread}</span>}
          </Link>
        );
      })}
      <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`}><span className="grid h-7 w-12 place-items-center"><Menu className="h-5 w-5" aria-hidden /></span>Menu</label>
    </nav>
  );
}
