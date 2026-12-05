"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Building2 } from "lucide-react";
import { WhatsNewLink } from "./whats-new";
import { navRow } from "./sidebar";

const tile = "grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-muted group-hover:text-fg";

/**
 * Outils rangés sous le logo (demande du porteur, 05/12/2026 : plus rien en haut de l'écran) :
 * notifications, nouveautés et plateforme (super-administrateur). Recherche et boîte à idées retirées (05/12/2026).
 * Le sélecteur d'organisation et la démonstration (formulaires serveur) arrivent par `before`.
 */
export function SideTools({ search, unread, version, seenRelease, platformAdmin, before }: { search: boolean; unread: number; version: string; seenRelease: string | null; platformAdmin: boolean; before?: React.ReactNode }) {
  const path = usePathname();
  const on = (p: string) => path === p || path.startsWith(`${p}/`);
  return (
    <>
      {before}
      <Link href="/notifications" aria-current={on("/notifications") ? "page" : undefined} title="Notifications" className={navRow(on("/notifications"))}
        aria-label={unread ? `Notifications : ${unread} non lue(s)` : "Notifications"}>
        <span className={tile}><Bell className="h-4 w-4" aria-hidden /></span><span className="nav-label flex-1 truncate">Notifications</span>
        {unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-aube px-1.5 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
      </Link>
      {/* Nouveautés : réservées au super-administrateur du site (demande du porteur, 05/12/2026). */}
      {platformAdmin && <WhatsNewLink version={version} seen={seenRelease} active={on("/nouveautes")} className={navRow(on("/nouveautes"))} tile={tile} />}
      {platformAdmin && (
        <Link href="/plateforme" aria-current={on("/plateforme") ? "page" : undefined} title="Plateforme" className={navRow(on("/plateforme"))}>
          <span className={tile}><Building2 className="h-4 w-4" aria-hidden /></span><span className="nav-label flex-1 truncate">Plateforme</span>
        </Link>
      )}
    </>
  );
}
