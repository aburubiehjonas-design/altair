import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/** Marketing › Instagram (v0.449) : publications, programmer, photos, statistiques, profil et connexion. */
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
          { href: "/instagram/statistiques", label: "Statistiques" },
          { href: "/instagram/profil", label: "Profil" },
          { href: "/instagram/connexion", label: "Connexion" },
        ]}
      />
      {children}
    </>
  );
}
