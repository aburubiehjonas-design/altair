import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { PurchasingGroupTabs } from "@/components/purchasing/group-tabs";
import { FreshPurchases } from "@/components/purchasing/fresh-purchases";
import { KeptSends } from "@/components/purchasing/kept-sends";
import { KeptLosses } from "@/components/purchasing/kept-losses";

export default async function StocksLayout({ children }: { children: ReactNode }) {
  const s = await requirePage();
  // Restaurants (v0.235) : seuls les inventaires (et leur historique) leur sont ouverts, sans onglets vers le reste du stock.
  if (!isCentralPurchasing(s.user))
    return (
      <>
        <PurchasingGroupTabs />
        <FreshPurchases />
        <KeptSends />
        <KeptLosses />
        {children}
      </>
    );
  return (
    <>
      <SubNav
        label="Sections du stock"
        items={[
          { href: "/stocks", label: "Stock", exact: true, match: ["/stocks/produits"] },
          { href: "/stocks/inventaires", label: "Inventaires" },
          { href: "/stocks/pertes", label: "Pertes" },
          { href: "/stocks/dates-limites", label: "Dates limites" },
          { href: "/stocks/transferts", label: "Transferts" },
          { href: "/stocks/seuils", label: "Seuils de stock" },
          { href: "/stocks/ecarts", label: "Théorique / réel" },
          { href: "/stocks/rotation", label: "Rotation" },
        ]}
      />
      <FreshPurchases />
      <KeptSends />
      <KeptLosses />
      {children}
    </>
  );
}
