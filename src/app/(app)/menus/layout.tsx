import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pathHidden, viewOf } from "@/lib/modules/packs";

export default async function MenusLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("recipes.view");
  // Carte et menus masqués à la demande du porteur (05/12/2026) : seuls les onglets visibles de l'organisation sont proposés.
  const view = viewOf(s.org);
  return (
    <>
      <SubNav
        label="Sections des fiches techniques"
        items={[
          {
            href: "/menus",
            label: "Fiches techniques",
            exact: true,
            match: ["/menus/"],
            exclude: [
              "/menus/correspondances",
              "/menus/engineering",
              "/menus/repas-personnel",
              "/menus/allergenes",
              "/menus/mise-en-place",
            ],
          },
          { href: "/menus/correspondances", label: "Ventes ↔ fiches" },
          { href: "/menus/engineering", label: "Rentabilité de la carte" },
          { href: "/menus/allergenes", label: "Allergènes" },
          // Audit 60 métiers A-45 (v0.562).
          { href: "/menus/mise-en-place", label: "Mise en place" },
          { href: "/menus/repas-personnel", label: "Repas du personnel" },
          // Formules, menus de groupe et d'événement : gérés avec les devis (Commercial).
          ...(hasPermission(s.ctx, "quotes.view")
            ? [{ href: "/commercial/menus", label: "Mes menus et événements" }]
            : []),
        ].filter((i) => !pathHidden(i.href, view))}
      />
      {children}
    </>
  );
}
