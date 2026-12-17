import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

export default async function StudioLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Sections Studio"
        items={[
          { href: "/studio", label: "Visuels", exact: true, match: ["/studio/nouveau"] },
          { href: "/studio/mediatheque", label: "Médiathèque" },
          { href: "/studio/charte", label: "Charte graphique" },
        ]}
      />
      {children}
    </>
  );
}
