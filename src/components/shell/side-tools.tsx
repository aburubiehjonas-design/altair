"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Building2, Lightbulb, Search } from "lucide-react";
import { WhatsNewLink } from "./whats-new";
import { navRow } from "./sidebar";

const tile = "grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-muted group-hover:text-fg";

/**
 * Outils rangés sous le logo (demande du porteur, 05/12/2026 : plus rien en haut de l'écran) :
 * recherche, idée ou souci (emporte la page en cours comme contexte), notifications, nouveautés, plateforme.
 * Le sélecteur d'organisation et la démonstration (formulaires serveur) arrivent par `before`.
 */
export function SideTools({ search, unread, version, seenRelease, platformAdmin, before }: { search: boolean; unread: number; version: string; seenRelease: string | null; platformAdmin: boolean; before?: React.ReactNode }) {
  const path = usePathname();
  const from = path.startsWith("/idees") || path.startsWith("/notifications") ? "" : `?depuis=${encodeURIComponent(path)}`;
  const on = (p: string) => path === p || path.startsWith(`${p}/`);
  return (
    <>
      {before}
      {search && (
        <form method="get" action="/recherche" role="search" className="nav-extra relative pb-1" data-global-search>
          <label htmlFor="global-q" className="sr-only">Rechercher dans ALTAIR</label>
          <Search className="pointer-events-none absolute left-3.5 top-[18px] h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input id="global-q" name="q" type="search" minLength={2} maxLength={60} placeholder="Rechercher…" autoComplete="off"
            className="h-9 w-full min-w-0 rounded-full border border-border bg-surface pl-9 pr-3 text-[13px] text-fg shadow-xs placeholder:text-muted" />
        </form>
      )}
      {search && (
        <Link href="/recherche" aria-current={on("/recherche") ? "page" : undefined} title="Rechercher" className={`${navRow(on("/recherche"))} nav-rail-only`} data-search-link>
          <span className={tile}><Search className="h-4 w-4" aria-hidden /></span><span className="nav-label flex-1 truncate">Rechercher</span>
        </Link>
      )}
      <Link href={`/idees/nouvelle${from}`} aria-current={on("/idees") ? "page" : undefined} title="Proposer une idée, signaler un problème, poser une question" className={navRow(on("/idees"))}>
        <span className={tile}><Lightbulb className="h-4 w-4" aria-hidden /></span><span className="nav-label flex-1 truncate">Une idée ? Un souci ?</span>
      </Link>
      <Link href="/notifications" aria-current={on("/notifications") ? "page" : undefined} title="Notifications" className={navRow(on("/notifications"))}
        aria-label={unread ? `Notifications : ${unread} non lue(s)` : "Notifications"}>
        <span className={tile}><Bell className="h-4 w-4" aria-hidden /></span><span className="nav-label flex-1 truncate">Notifications</span>
        {unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-aube px-1.5 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
      </Link>
      <WhatsNewLink version={version} seen={seenRelease} active={on("/nouveautes")} className={navRow(on("/nouveautes"))} tile={tile} />
      {platformAdmin && (
        <Link href="/plateforme" aria-current={on("/plateforme") ? "page" : undefined} title="Plateforme" className={navRow(on("/plateforme"))}>
          <span className={tile}><Building2 className="h-4 w-4" aria-hidden /></span><span className="nav-label flex-1 truncate">Plateforme</span>
        </Link>
      )}
    </>
  );
}
