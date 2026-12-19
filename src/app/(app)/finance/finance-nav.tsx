"use client";
import { usePathname } from "next/navigation";
import { SubNav } from "@/components/shell/sub-nav";
import type { SubPage } from "@/components/shell/sub-pages";

type Tab = SubPage & { accounting?: boolean; back?: boolean };

/**
 * Menu Finance regroupé (UX-006) : chaque rubrique du menu latéral montre ici les onglets de ses pages.
 * « Charges » reste seule (droit distinct).
 * Audit Finance FI-10 (v0.601) : deux résultats seulement en tête, « Mon argent » (estimation de gestion) et « Chiffres du
 * comptable » (Pennylane, officiel) ; Bénéfice, Résultat, Masse salariale et Commissions passent dans « Détail ».
 * FI-03 : les onglets de la comptabilité ne s'affichent qu'avec le droit « Comptabilité » (accounting.view).
 * `back` : lien de retour, jamais utilisé pour reconnaître la rubrique en cours.
 */
const SECTIONS: Tab[][] = [
  [
    { href: "/finance/factures", label: "Fournisseurs", exclude: ["/finance/factures/clients"] },
    { href: "/finance/factures/clients", label: "Clients" },
  ],
  [
    { href: "/finance/mon-argent", label: "Mon argent" },
    { href: "/finance/comptable", label: "Chiffres du comptable", exact: true, accounting: true },
    { href: "/finance/comptable/ecritures", label: "Écritures", accounting: true },
    { href: "/finance/comptable/exports", label: "Exports", accounting: true },
    { href: "/finance/benefice", label: "Détail", back: true },
  ],
  [
    { href: "/finance/mon-argent", label: "Mon argent", back: true },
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

export function financeSection(path: string, accounting: boolean): SubPage[] | null {
  const tabs = SECTIONS.find((x) =>
    x.some((t) => !t.back && (path === t.href || (!t.exact && path.startsWith(`${t.href}/`)))),
  );
  if (!tabs) return null;
  return tabs
    .filter((t) => accounting || !t.accounting)
    .map(({ accounting: _a, back: _b, ...t }) => (void _a, void _b, t));
}

export function FinanceNav({ accounting }: { accounting: boolean }) {
  const tabs = financeSection(usePathname(), accounting);
  return tabs && tabs.length > 1 ? <SubNav label="Rubrique Finance" items={tabs} /> : null;
}
