import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function QuotesLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("quotes.view");
  return (
    <>
      <SubNav
        label="Sections devis"
        items={[
          { href: "/devis", label: "Devis", exact: true },
          ...(hasPermission(s.ctx, "quotes.manage") ? [{ href: "/devis/nouveau", label: "Nouveau devis" }] : []),
        ]}
      />
      {children}
    </>
  );
}
