import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";

/** Marketing › Xiaohongshu (v0.791). Le compte se relie dans Réglages › Connexions, comme les autres. */
export default async function XiaohongshuLayout({ children }: { children: ReactNode }) {
  const s = await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Pages Xiaohongshu"
        items={[
          { href: "/xiaohongshu", label: "Publications", exact: true },
          // Comme Instagram et Facebook : sans le droit de préparer, l'onglet menait à « Accès refusé ».
          ...(hasPermission(s.ctx, "marketing.manage") ? [{ href: "/xiaohongshu/preparer", label: "Préparer" }] : []),
          { href: "/xiaohongshu/commentaires", label: "Commentaires" },
          { href: "/xiaohongshu/statistiques", label: "Statistiques" },
          { href: "/xiaohongshu/automatique", label: "Automatique" },
        ]}
      />
      {children}
    </>
  );
}
