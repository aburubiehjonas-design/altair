import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("marketing.view");
  return (
    <>
      <SubNav label="Sections marketing" items={[
        { href: "/marketing", label: "Campagnes", exact: true },
        ...(hasPermission(s.ctx.role, "marketing.manage") ? [{ href: "/marketing/nouvelle", label: "Nouvelle campagne" }] : []),
      ]} />
      {children}
    </>
  );
}
