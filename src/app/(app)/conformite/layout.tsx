import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function ConformiteLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("compliance.view");
  return (
    <>
      <SubNav
        label="Sections conformité"
        items={[
          { href: "/conformite", label: "Obligations", exact: true },
          { href: "/conformite/sos", label: "S.O.S. contrôle" },
          { href: "/conformite/registres", label: "Registres" },
          { href: "/conformite/calendrier", label: "Calendrier fiscal et social" },
          { href: "/conformite/duerp", label: "DUERP" },
          { href: "/conformite/affichages", label: "Affichages" },
          { href: "/conformite/profil", label: "Profil réglementaire" },
          // Données RH de conformité : team.sensitive seulement (ADR-095).
          ...(hasPermission(s.ctx, "team.view") && hasPermission(s.ctx, "team.sensitive")
            ? [{ href: "/conformite/rh", label: "Suivi RH" }]
            : []),
          ...(hasPermission(s.ctx, "privacy.view")
            ? [{ href: "/conformite/rgpd", label: "Données personnelles (RGPD)" }]
            : []),
        ]}
      />
      {children}
    </>
  );
}
