import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function IntelligenceLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("ai.use");
  return (
    <>
      <SubNav
        label="Sections assistant"
        items={[
          { href: "/intelligence", label: "Assistant", exact: true },
          { href: "/intelligence/recommandations", label: "Recommandations" },
          ...(hasPermission(s.ctx, "purchases.view") || hasPermission(s.ctx, "recipes.view")
            ? [{ href: "/intelligence/actions", label: "Actions à valider" }]
            : []),
          ...(hasPermission(s.ctx, "connect.manage") ? [{ href: "/intelligence/reglages", label: "Réglages" }] : []),
        ]}
      />
      {children}
    </>
  );
}
