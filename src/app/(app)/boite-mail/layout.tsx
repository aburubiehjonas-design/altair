import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function MailLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav
        label="Sections boîte mail"
        items={[
          { href: "/boite-mail", label: "Réception", exact: true },
          { href: "/boite-mail/factures", label: "Factures et pièces reçues" },
          { href: "/boite-mail/reponses", label: "Réponses à relire" },
          { href: "/boite-mail/boites", label: "Boîtes reliées" },
        ]}
      />
      {children}
    </>
  );
}
