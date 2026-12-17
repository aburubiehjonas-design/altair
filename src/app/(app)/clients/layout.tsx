import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function ClientsLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("customers.view");
  return (
    <>
      <SubNav
        label="Sections clientèle"
        items={[
          { href: "/clients", label: "Fiches clients", exact: true },
          { href: "/clients/analyse", label: "Analyse" },
          { href: "/clients/fidelite", label: "Fidélité" },
          ...(hasPermission(s.ctx, "customers.manage") ? [{ href: "/clients/nouveau", label: "Nouveau client" }] : []),
        ]}
      />
      {children}
    </>
  );
}
