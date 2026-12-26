"use client";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";
import type { QuickAction } from "@/lib/shell/quick-actions";
import { categoryOfPath, type NavCategory } from "@/lib/shell/categories";
import { Menu, Plus } from "lucide-react";
import { NavIcon } from "./sidebar";

/**
 * Une seule barre au téléphone (audit UX du 19/12/2026, lot 2, B1) : dans l'application web, un compte qui a un accueil voit
 * partout la même barre, Accueil puis ses modules (trois au plus, celui de la page en cours toujours présent) puis « Plus ».
 * Les pages d'un module se choisissent en haut (« Page ▾ », SubNav). Les applications des stores, les tablettes liées et les
 * comptes de terrain (cuisine, salarié) gardent leur barre, qui ne change déjà pas d'un écran à l'autre.
 */
const NOT_MODULES = new Set(["espace", "pilotage", "reglages"]);
const LAST_MODULE_KEY = "altair:dernier-module";
const MODULE_SHORT: Record<string, string> = {
  rh: "Planning",
  clients: "Salle",
  marketing: "Marketing",
  administratif: "Papiers",
};
export type ModuleBarTab = { href: string; label: string; iconName: string; code: string };
/**
 * `last` (audit design D-14, v0.751) : module ouvert en dernier. Sur une page hors module (Réglages, Notifications, Accueil),
 * la dernière case garde ce module au lieu de revenir au module par défaut : la barre ne change plus sous le doigt.
 */
export function moduleBar(
  path: string,
  categories: readonly NavCategory[],
  home: string,
  max = 3,
  last: string | null = null,
): ModuleBarTab[] {
  const mods = categories.filter((c) => !NOT_MODULES.has(c.code));
  const own = categoryOfPath(path, categories);
  const cur = own && !NOT_MODULES.has(own) ? own : last;
  const shown = mods.slice(0, max);
  const extra = mods.find((c) => c.code === cur);
  if (extra && !shown.includes(extra)) shown[shown.length - 1] = extra;
  return [
    { href: home, label: "Accueil", iconName: "LayoutDashboard", code: "accueil" },
    ...shown.map((c) => ({ href: c.href, label: MODULE_SHORT[c.code] ?? c.label, iconName: c.icon, code: c.code })),
  ];
}
/** Onglet allumé de la barre unique : le module de la page, sinon Accueil sur la page d'accueil et le pilotage. */
export function moduleBarActive(path: string, categories: readonly NavCategory[], tabs: readonly ModuleBarTab[]) {
  const cur = categoryOfPath(path, categories);
  const hit = tabs.find((t) => t.code === cur);
  if (hit) return hit.code;
  return path === tabs[0]?.href || cur === "pilotage" ? "accueil" : null;
}

export function UnifiedTabBar({
  categories,
  home,
  actions,
}: {
  categories: readonly NavCategory[];
  /** Accueil du compte. */
  home: string;
  /** Bouton « + » (C2) : raccourcis de terrain permis à ce compte (`quickActionsFor`). */
  actions: readonly QuickAction[];
}) {
  const path = usePathname();
  // Avec le bouton « + », deux modules au plus (le module de la page reste toujours visible) : 6 cases tiennent à 320 px.
  const pageModule = categoryOfPath(path, categories);
  const last = useStored(LAST_MODULE_KEY);
  useEffect(() => {
    if (pageModule && !NOT_MODULES.has(pageModule) && readStored(LAST_MODULE_KEY) !== pageModule)
      writeStored(LAST_MODULE_KEY, pageModule);
  }, [pageModule]);
  const tabs = moduleBar(path, categories, home, actions.length ? 2 : 3, last);
  const active = moduleBarActive(path, categories, tabs);
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === path;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenAt(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const item =
    "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-tab font-semibold touch-manipulation";
  const link = (t: ModuleBarTab) => {
    const on = t.code === active;
    return (
      <Link
        prefetch={false}
        key={t.code}
        href={t.href}
        aria-current={on ? "page" : undefined}
        className={`${item} relative ${on ? "text-accent" : "text-muted"}`}
      >
        <span
          className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${on ? "bg-accent-soft" : ""}`}
        >
          <NavIcon name={t.iconName} className="h-5 w-5" />
        </span>
        <span className="max-w-full truncate px-0.5 max-[359px]:px-0 max-[359px]:tracking-tighter">{t.label}</span>
      </Link>
    );
  };
  const half = Math.ceil(tabs.length / 2);
  return (
    <>
      {open && (
        <div className="print:hidden fixed inset-0 z-40 lg:hidden" data-quick-sheet>
          <button
            type="button"
            aria-label="Fermer"
            className="absolute inset-0 bg-fg/30"
            onClick={() => setOpenAt(null)}
          />
          <div
            role="dialog"
            aria-label="Actions rapides"
            className="absolute inset-x-0 bottom-0 rounded-t-sheet border-t border-border bg-surface px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 shadow-pop"
          >
            <DialogKeyboard escape={false} />
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <p className="mb-2 text-meta font-semibold text-muted">Ajouter</p>
            <ul className="divide-y divide-border">
              {actions.map((a) => (
                <li key={a.href}>
                  <Link
                    prefetch={false}
                    href={a.href}
                    onClick={() => setOpenAt(null)}
                    className="flex min-h-12 items-center gap-3 py-2 text-body font-medium text-fg"
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-accent">
                      <NavIcon name={a.icon} className="h-5 w-5" />
                    </span>
                    {a.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <nav
        aria-label="Raccourcis"
        data-unified-tabbar
        className="print:hidden fixed inset-x-0 bottom-0 z-30 flex h-[var(--tabbar-h)] border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] backdrop-blur-xl lg:hidden"
      >
        {tabs.slice(0, half).map(link)}
        {actions.length > 0 && (
          <span className={item}>
            <button
              type="button"
              aria-label="Actions rapides"
              aria-expanded={open}
              data-quick-add
              onClick={() => setOpenAt(open ? null : path)}
              className="grid h-11 w-11 place-items-center rounded-full bg-accent text-white shadow-pop touch-manipulation"
            >
              <Plus className="h-6 w-6" aria-hidden />
            </button>
          </span>
        )}
        {tabs.slice(half).map(link)}
        <label htmlFor="nav-toggle" className={`${item} cursor-pointer text-muted`} data-module-more>
          <span className="grid h-7 w-12 place-items-center">
            <Menu className="h-5 w-5" aria-hidden />
          </span>
          Plus
        </label>
      </nav>
    </>
  );
}
