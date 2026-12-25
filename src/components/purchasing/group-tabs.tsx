import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { PurchasingGroupTabsClient, type PurchasingGroup } from "./group-tabs-client";
import { ReservedNotice } from "./reserved-notice";

/**
 * Groupes du menu Achats des restaurants (audit Achats A-01, 14/12/2026) : le menu n'a plus que les gestes du quotidien ;
 * les pages de gestion se retrouvent en onglets de leur groupe (Inventaire, Fournisseurs et prix, Suivi).
 */
export async function PurchasingGroupTabs() {
  const s = await requirePage();
  if (!s.ctx || isCentralPurchasing(s.user)) return null;
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(s.ctx!, p);
  const groups: PurchasingGroup[] = [
    {
      label: "Inventaire",
      items: can("stock.view")
        ? [
            { href: "/stocks/inventaires", label: "Inventaires" },
            { href: "/stocks/pertes", label: "Pertes" },
            { href: "/stocks/ratio-matiere", label: "Ratio matière", also: ["/stocks/ecarts"] },
            { href: "/stocks/dates-limites", label: "Dates limites" },
          ]
        : [],
    },
    {
      label: "Fournisseurs et prix",
      items: [
        { href: "/fournisseurs", label: "Fournisseurs" },
        { href: "/achats/mercuriales", label: "Mercuriales" },
        { href: "/achats/comparatif", label: "Meilleur prix" },
      ],
    },
    {
      label: "Suivi des achats",
      items: [
        { href: "/achats/tableau-de-bord", label: "Tableau de bord" },
        { href: "/achats/commandes", label: "Commandes" },
        { href: "/achats/controle", label: "Contrôle" },
        { href: "/achats/avoirs", label: "Avoirs" },
        { href: "/achats/prix/hausses", label: "Hausses de prix" },
        ...(can("purchases.approve") || can("budget.manage") ? [{ href: "/achats/budgets", label: "Budgets" }] : []),
        // La page compare aussi les pertes et les écarts de stock (C08-081).
        ...(can("stock.view") ? [{ href: "/achats/etablissements", label: "Établissements" }] : []),
      ],
    },
  ];
  return (
    <>
      <PurchasingGroupTabsClient groups={groups} />
      {/* Sans Suspense : l'explication arrivait après la page et la poussait de 130 px vers le bas (C10-034). */}
      <ReservedNotice />
    </>
  );
}
