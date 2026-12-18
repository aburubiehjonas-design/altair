import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/** Marketing › Instagram (v0.449) : publications, programmer, photos, profil ; statistiques réunies et connexion dans Réglages (v0.568). */
export default async function InstagramLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Sections Instagram"
        items={[
          { href: "/instagram", label: "Publications", exact: true },
          { href: "/instagram/programmer", label: "Programmer" },
          { href: "/instagram/photos", label: "Mes photos" },
          { href: "/reseaux-sociaux/statistiques", label: "Statistiques" },
          { href: "/instagram/profil", label: "Profil" },
        ]}
      />
      {children}
    </>
  );
}
