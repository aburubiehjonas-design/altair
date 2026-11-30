import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function BankLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("bank.view");
  const manage = hasPermission(s.ctx.role, "bank.manage");
  return (
    <>
      <SubNav label="Sections banque" items={[
        { href: "/banque", label: "Trésorerie", exact: true },
        { href: "/banque/tresorerie", label: "Prévision et échéances" },
        { href: "/banque/operations", label: "Opérations" },
        ...(manage ? [{ href: "/banque/import", label: "Importer un relevé" }] : []),
        { href: "/banque/previsions", label: "Flux prévus" },
        { href: "/banque/comptes", label: "Comptes et règles" },
        { href: "/banque/pennylane", label: "Pennylane" },
      ]} />
      {children}
    </>
  );
}
