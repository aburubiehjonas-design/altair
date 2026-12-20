import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/** Marketing › Facebook (v0.449) : publications, programmer, photos, page ; statistiques réunies et connexion dans Réglages (v0.569). */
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
          { href: "/facebook/commentaires", label: "Commentaires" },
          { href: "/reseaux-sociaux/statistiques", label: "Statistiques" },
          { href: "/facebook/page", label: "Ma page" },
          { href: "/facebook/avis", label: "Avis" },
        ]}
      />
      {children}
    </>
  );
}
