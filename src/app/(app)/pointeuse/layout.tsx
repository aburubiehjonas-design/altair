import type { ReactNode } from "react";
import { headers } from "next/headers";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { ManifestSync } from "@/components/shell/manifest-sync";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pathHidden, viewOf } from "@/lib/modules/packs";

/** Application installable du module : sa propre icône sur l'écran d'accueil (v0.224). */
export const metadata = moduleAppMetadata("pointeuse");

export default async function ClockLayout({ children }: { children: ReactNode }) {
  const s = await requirePage();
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(s.ctx, p);
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const items = [
    ...(can("clock.view")
      ? [
          { href: "/pointeuse", label: "Aujourd'hui", exact: true },
          // Heures de l'équipe : responsables seulement (AP-08), pas l'accès « Pointeuse » seul.
          ...(can("team.view") ? [{ href: "/pointeuse/semaine", label: "Semaine" }] : []),
        ]
      : []),
    ...(can("clock.kiosk") ? [{ href: "/pointeuse/borne", label: "Borne" }] : []),
    ...(can("clock.manage")
      ? [
          { href: "/pointeuse/emargement", label: "Émargement" },
          { href: "/pointeuse/reglages", label: "Réglages" },
          { href: "/pointeuse/paie", label: "Détail de la paie" },
          { href: "/pointeuse/appareils", label: "Tablettes et téléphones" },
        ]
      : []),
  ].filter((i) => !pathHidden(i.href, viewOf(s.org)) && (!app || storeAppAllows(app, i.href))); // « Téléphone et report » masqué (05/12/2026)
  return (
    <>
      {items.length > 1 && <SubNav label="Sections pointeuse" items={items} />}
      <ManifestSync prefix="/pointeuse" />
      {children}
    </>
  );
}
