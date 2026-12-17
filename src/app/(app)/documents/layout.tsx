import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

export default async function DocumentsLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("documents.view");
  return (
    <>
      <SubNav
        label="Sections documents"
        items={[
          { href: "/documents", label: "Documents et échéances", exact: true },
          ...(hasPermission(s.ctx, "documents.manage")
            ? [{ href: "/documents/nouveau", label: "Ajouter un document" }]
            : []),
        ]}
      />
      {children}
    </>
  );
}
