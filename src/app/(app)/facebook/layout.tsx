import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";

/** Marketing › Facebook (v0.449) : publications, programmer, photos, page ; statistiques réunies et connexion dans Réglages (v0.569). */
export default async function FacebookLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Sections Facebook"
        items={[
          { href: "/facebook", label: "Publications", exact: true },
          // Programmer demande le droit de publier : en lecture seule, la page serait refusée.
          ...(hasPermission(s.ctx, "marketing.manage") ? [{ href: "/facebook/programmer", label: "Programmer" }] : []),
          { href: "/facebook/automatique", label: "Automatique" },
          { href: "/facebook/photos", label: "Mes photos" },
          { href: "/facebook/commentaires", label: "Commentaires" },
          { href: "/reseaux-sociaux/statistiques", label: "Statistiques" },
          { href: "/facebook/page", label: "Ma page" },
          ...(lienOuvrable(s.ctx, "/facebook/avis") ? [{ href: "/facebook/avis", label: "Avis" }] : []),
        ]}
      />
      {children}
    </>
  );
}
