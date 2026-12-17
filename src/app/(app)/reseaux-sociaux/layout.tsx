import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/** Pages communes des réseaux (détail d'une publication, visuel du Studio, idées) : Instagram et Facebook ont leurs entrées (v0.449). */
export default async function SocialLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Réseaux sociaux"
        items={[
          { href: "/instagram", label: "Instagram" },
          { href: "/facebook", label: "Facebook" },
          { href: "/reseaux-sociaux/nouveau", label: "Visuel du Studio" },
          { href: "/reseaux-sociaux/idees", label: "Idées et horaires" },
        ]}
      />
      {children}
    </>
  );
}
