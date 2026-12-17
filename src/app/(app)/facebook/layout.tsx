import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/** Marketing › Facebook (v0.449) : publications, programmer, photos, statistiques, page et connexion. */
export default async function FacebookLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Sections Facebook"
        items={[
          { href: "/facebook", label: "Publications", exact: true },
          { href: "/facebook/programmer", label: "Programmer" },
          { href: "/facebook/photos", label: "Mes photos" },
          { href: "/facebook/statistiques", label: "Statistiques" },
          { href: "/facebook/page", label: "Ma page" },
          { href: "/facebook/connexion", label: "Connexion" },
        ]}
      />
      {children}
    </>
  );
}
