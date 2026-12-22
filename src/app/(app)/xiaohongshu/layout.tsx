import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

/** Marketing › Xiaohongshu (v0.791). Le compte se relie dans Réglages › Connexions, comme les autres. */
export default async function XiaohongshuLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return (
    <>
      <SubNav
        label="Pages Xiaohongshu"
        items={[
          { href: "/xiaohongshu", label: "Publications", exact: true },
          { href: "/xiaohongshu/preparer", label: "Préparer" },
          { href: "/xiaohongshu/commentaires", label: "Commentaires" },
          { href: "/xiaohongshu/statistiques", label: "Statistiques" },
          { href: "/xiaohongshu/automatique", label: "Automatique" },
        ]}
      />
      {children}
    </>
  );
}
