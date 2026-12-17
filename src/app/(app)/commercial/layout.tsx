import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function CommercialLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("quotes.view");
  return (
    <>
      <SubNav
        label="Sections commercial"
        items={[
          { href: "/commercial", label: "Demandes", exact: true, exclude: ["/commercial/menus"] },
          ...(hasPermission(s.ctx, "quotes.manage")
            ? [{ href: "/commercial/nouveau", label: "Nouvelle demande" }]
            : []),
          { href: "/commercial/menus", label: "Menus prédéfinis" },
          { href: "/devis", label: "Devis" },
        ]}
      />
      {children}
    </>
  );
}
