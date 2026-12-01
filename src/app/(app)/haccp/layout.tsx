import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function HaccpLayout({ children }: { children: ReactNode }) {
  const s = await currentSession();
  // Lien vers la gestion des tablettes : responsables HACCP connectés avec leur compte (jamais sur la tablette).
  const tablets = !!s?.ctx && !s.tablet && hasPermission(s.ctx, "haccp.manage");
  // Sur la tablette HACCP, la navigation passe par les onglets du bas (Accueil, Historique, Tâches, Paramètres).
  if (s?.tablet) return <>{children}</>;
  return (
    <>
      <SubNav label="Sections HACCP" items={[
        { href: "/haccp", label: "Aujourd'hui", exact: true, match: ["/haccp/releves"] },
        { href: "/haccp/actions-correctives", label: "Actions correctives" },
        { href: "/haccp/temperatures", label: "Températures" },
        { href: "/haccp/receptions", label: "Réceptions" },
        { href: "/haccp/nettoyage", label: "Nettoyage" },
        { href: "/haccp/checklists", label: "Check-lists" },
        { href: "/haccp/huiles", label: "Huiles" },
        { href: "/haccp/temperatures-produit", label: "T° produit" },
        { href: "/haccp/tracabilite", label: "Traçabilité" },
        { href: "/haccp/etiquettes", label: "Étiquettes" },
        { href: "/haccp/qualite", label: "Qualité des plats" },
        { href: "/haccp/rappels", label: "Rappels produits" },
        { href: "/haccp/nuisibles", label: "Nuisibles" },
        { href: "/haccp/suivi", label: "Suivi par jour" },
        { href: "/haccp/historique", label: "Historique" },
        { href: "/haccp/dossier", label: "Dossier PDF" },
        { href: "/haccp/equipements", label: "Équipements" },
        ...(tablets ? [{ href: "/tablettes", label: "Tablette" }] : []),
        { href: "/haccp/sondes", label: "Sondes" },
      ]} />
      {children}
    </>
  );
}
