import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

export default async function SocialLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav label="Sections Réseaux sociaux" items={[
        { href: "/reseaux-sociaux", label: "Calendrier", exact: true },
        { href: "/reseaux-sociaux/nouveau", label: "Programmer" },
        { href: "/reseaux-sociaux/idees", label: "Idées et horaires" },
        { href: "/reseaux-sociaux/statistiques", label: "Statistiques" },
        { href: "/reseaux-sociaux/reglages", label: "Automatique et connexion" },
      ]} />
      {children}
    </>
  );
}
