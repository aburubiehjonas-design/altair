import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

export default async function PurchasesLayout({ children }: { children: ReactNode }) {
  // Tablette Achats : pas de gestion des appareils depuis l'appareil lui-même (v0.211).
  const s = await requirePage();
  return (
    <>
      {/* Téléphone et tablette : la barre du bas et l'accueil du module remplacent ces onglets (v0.203). */}
      <div className="hidden lg:block"><SubNav label="Sections des achats" items={[
        { href: "/achats/accueil", label: "Accueil" },
        { href: "/achats/catalogue", label: "Commander" },
        { href: "/achats/commandes", label: "Commandes", match: ["/achats/commandes-groupees"] },
        { href: "/achats/receptions", label: "Réceptions" },
        { href: "/achats/mercuriales", label: "Mercuriales" },
        { href: "/achats/comparatif", label: "Meilleur prix" },
        { href: "/achats", label: "Factures et avoirs", exact: true, match: ["/achats/factures"] },
        { href: "/achats/avoirs", label: "Demandes d'avoir" },
        { href: "/achats/prix", label: "Prix" },
        { href: "/achats/reglages", label: "Réglages" },
        ...(s.tablet ? [] : [{ href: "/achats/appareils", label: "Tablettes et téléphones" }]),
      ]} /></div>
      {children}
    </>
  );
}
