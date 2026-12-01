import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";

export default function PurchasesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SubNav label="Sections des achats" items={[
        { href: "/achats", label: "Factures et avoirs", exact: true, match: ["/achats/factures"] },
        { href: "/achats/commandes/du-jour", label: "Commandes du jour" },
        { href: "/achats/commandes", label: "Commandes", match: ["/achats/commandes-groupees"], exclude: ["/achats/commandes/du-jour"] },
        { href: "/achats/demandes-de-prix", label: "Demandes de prix" },
        { href: "/achats/avoirs", label: "Demandes d'avoir" },
        { href: "/achats/prix", label: "Prix" },
        { href: "/achats/comparatif", label: "Comparatif" },
        { href: "/achats/reglages", label: "Réglages" },
      ]} />
      {children}
    </>
  );
}
