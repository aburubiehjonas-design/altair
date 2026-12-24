import type { ReactNode } from "react";
import "./haccp.css";
import { HaccpOfflineSync } from "./offline-sync";
import { moduleAppMetadata } from "@/lib/pwa/module-apps";
import { EcranAJour } from "@/components/haccp/ecran-a-jour";
import { ChiffresLatins } from "@/components/haccp/chiffres-latins";
import { ToucheSuivant } from "@/components/haccp/touche-suivant";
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
  if (s?.tablet)
    return (
      <>
        <ManifestSync prefix="/haccp" />
        <div data-haccp>
          <HaccpOfflineSync />
          <ToucheSuivant />
          <ChiffresLatins />
          <EcranAJour />
          {children}
        </div>
      </>
    );
  return (
    <>
      <SubNav
        label="Sections HACCP"
        phoneHiddenAt={["/haccp"]}
        items={[
          ...HACCP_FIELD_TABS.filter((t) => !("record" in t) || (s?.ctx && hasPermission(s.ctx, "haccp.record"))).map(
            (t) => ({ href: t.href, label: t.label, exact: "exact" in t ? t.exact : undefined }),
          ),
          { href: "/haccp/registres", label: "Tout le HACCP", match: HACCP_REGISTER_PATHS },
        ]}
      />
      <ManifestSync prefix="/haccp" />
      {/* H-03 : les phrases d'en-tête des pages HACCP tiennent sur une ligne à l'ordinateur, et disparaissent sur téléphone et tablette. */}
      <div data-haccp>
        <HaccpOfflineSync />
        <ToucheSuivant />
        <ChiffresLatins />
        <EcranAJour />
        {children}
      </div>
    </>
  );
}
