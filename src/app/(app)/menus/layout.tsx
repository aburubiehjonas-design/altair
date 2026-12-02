import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function MenusLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("recipes.view");
  return (
    <>
      <SubNav label="Sections des menus" items={[
        { href: "/menus", label: "Fiches techniques", exact: true, match: ["/menus/"], exclude: ["/menus/correspondances", "/menus/engineering", "/menus/repas-personnel", "/menus/allergenes"] },
        { href: "/menus/correspondances", label: "Ventes ↔ fiches" },
        { href: "/menus/engineering", label: "Rentabilité de la carte" },
        { href: "/menus/allergenes", label: "Allergènes" },
        { href: "/menus/repas-personnel", label: "Repas du personnel" },
        // Formules, menus de groupe et d'événement : gérés avec les devis (Commercial).
        ...(hasPermission(s.ctx, "quotes.view") ? [{ href: "/commercial/menus", label: "Mes menus et événements" }] : []),
      ]} />
      {children}
    </>
  );
}
