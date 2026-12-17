"use client";
import { usePathname } from "next/navigation";
import { SubNav } from "@/components/shell/sub-nav";

/**
 * Menu Finance regroupé (UX-006) : chaque rubrique du menu latéral montre ici les onglets de ses pages.
 * « Charges » reste seule (droit distinct).
 */
const SECTIONS = [
  [
    { href: "/finance/factures", label: "Fournisseurs", exclude: ["/finance/factures/clients"] },
    { href: "/finance/factures/clients", label: "Clients" },
  ],
  [
    { href: "/finance/mon-argent", label: "Mon argent" },
    { href: "/finance/comptable", label: "Chiffres du comptable", exact: true },
    { href: "/finance/comptable/ecritures", label: "Écritures" },
    { href: "/finance/comptable/exports", label: "Exports" },
    { href: "/finance/benefice", label: "Bénéfice" },
    { href: "/finance/resultat", label: "Résultat" },
    { href: "/finance/masse-salariale", label: "Masse salariale" },
    { href: "/finance/commissions", label: "Commissions et redevances" },
  ],
  [
    { href: "/finance/budget", label: "Budget" },
    { href: "/finance/previsions", label: "Prévisions" },
    { href: "/finance/simulations", label: "Simulations" },
    { href: "/finance/abonnements", label: "Abonnements" },
  ],
  [
    { href: "/finance/clotures", label: "Clôtures" },
    { href: "/finance/pre-bilan", label: "Pré-bilan" },
    { href: "/finance/categories-pennylane", label: "Catégories Pennylane" },
  ],
];

export function FinanceNav() {
  const path = usePathname();
  const tabs = SECTIONS.find((x) => x.some((t) => path === t.href || path.startsWith(`${t.href}/`)));
  return tabs ? <SubNav label="Rubrique Finance" items={tabs} /> : null;
}
