"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2 } from "lucide-react";
import { WhatsNewLink } from "./whats-new";
import { navRow } from "./sidebar";

const tile = "grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-muted group-hover:text-fg";

/**
 * Outils rangés sous le logo (demande du porteur, 05/12/2026 : plus rien en haut de l'écran) :
 * nouveautés et plateforme (super-administrateur). Les notifications sont une cloche en haut à droite (05/12/2026). Recherche et boîte à idées retirées (05/12/2026).
 * Le sélecteur d'organisation et la démonstration (formulaires serveur) arrivent par `before`.
 */
export function SideTools({ search, unread, version, seenRelease, platformAdmin, before }: { search: boolean; unread: number; version: string; seenRelease: string | null; platformAdmin: boolean; before?: React.ReactNode }) {
  const path = usePathname();
  const on = (p: string) => path === p || path.startsWith(`${p}/`);
  return (
    <>
      {before}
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
