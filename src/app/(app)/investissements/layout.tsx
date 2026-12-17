import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function InvestmentsLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("investments.view");
  return (
    <>
      <SubNav
        label="Sections investissements"
        items={[
          { href: "/investissements", label: "Simulations", exact: true },
          ...(hasPermission(s.ctx, "investments.manage")
            ? [{ href: "/investissements/nouveau", label: "Nouvelle simulation" }]
            : []),
        ]}
      />
      {children}
    </>
  );
}
