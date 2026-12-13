import type { ReactNode } from "react";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { ManifestSync } from "@/components/shell/manifest-sync";
import { SubNav } from "@/components/shell/sub-nav";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { HACCP_FIELD_TABS, HACCP_REGISTER_PATHS } from "@/lib/haccp/sections";

/** Application installable du module : sa propre icône sur l'écran d'accueil (v0.224). */
export const metadata = moduleAppMetadata("haccp");

export default async function HaccpLayout({ children }: { children: ReactNode }) {
  const s = await currentSession();
  // Sur la tablette HACCP, la navigation passe par les onglets du bas (Accueil, Historique, Tâches, Paramètres).
  if (s?.tablet) return <><ManifestSync prefix="/haccp" />{children}</>;
  return (
    <>
      <SubNav label="Sections HACCP" phoneHiddenAt={["/haccp"]} items={[
        ...HACCP_FIELD_TABS.filter((t) => !("record" in t) || (s?.ctx && hasPermission(s.ctx, "haccp.record"))).map((t) => ({ href: t.href, label: t.label, exact: "exact" in t ? t.exact : undefined })),
        { href: "/haccp/registres", label: "Registres et réglages", match: HACCP_REGISTER_PATHS },
      ]} />
      <ManifestSync prefix="/haccp" />
      {children}
    </>
  );
}
