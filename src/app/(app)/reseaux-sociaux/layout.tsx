import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/**
 * Pages communes des réseaux (détail d'une publication, idées) : Instagram et Facebook ont leurs entrées (v0.449). Audit
 * Marketing MKA-05 (21/12/2026) : Instagram et Facebook ne sont plus répétés ici (ils apparaissaient sous « Instagram »).
 */
export default async function SocialLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Réseaux sociaux"
        items={[
          { href: "/reseaux-sociaux/statistiques", label: "Statistiques" },
          { href: "/reseaux-sociaux/idees", label: "Idées et horaires" },
        ]}
      />
      {children}
    </>
  );
}
