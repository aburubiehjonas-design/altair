import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pennylaneAnswers } from "@/lib/services/finance/pennylane-commun";

/**
 * Audit Finance F-01, F-16, F-30 (v0.459) : quand Pennylane répond, trois onglets seulement ; tout vient de Pennylane.
 * Les relevés importés à la main restent un secours pour un établissement sans Pennylane.
 */
export default async function BankLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("bank.view");
  const manage = hasPermission(s.ctx, "bank.manage");
  const pennylane = await pennylaneAnswers(s.ctx);
  const items = pennylane
    ? [
        { href: "/banque", label: "Trésorerie", exact: true },
        { href: "/banque/mouvements", label: "Opérations" },
        { href: "/banque/previsions", label: "Flux prévus" },
        { href: "/banque/pennylane", label: "Pennylane" },
      ]
    : [
        { href: "/banque", label: "Trésorerie", exact: true },
        { href: "/banque/pennylane", label: "Pennylane" },
        { href: "/banque/releves", label: "Relevés (secours)" },
        { href: "/banque/operations", label: "Opérations" },
        ...(manage ? [{ href: "/banque/import", label: "Importer un relevé" }] : []),
        { href: "/banque/previsions", label: "Flux prévus" },
        { href: "/banque/comptes", label: "Comptes et règles" },
      ];
  return (
    <>
      <SubNav label="Sections trésorerie" items={items} />
      {children}
    </>
  );
}
