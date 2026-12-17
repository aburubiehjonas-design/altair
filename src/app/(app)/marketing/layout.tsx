import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Sections newsletter"
        items={[
          { href: "/marketing", label: "Newsletter", exact: true },
          ...(hasPermission(s.ctx, "marketing.manage") ? [{ href: "/marketing/nouvelle", label: "Nouvel envoi" }] : []),
        ]}
      />
      {children}
    </>
  );
}
