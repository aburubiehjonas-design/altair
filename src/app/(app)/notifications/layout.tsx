import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";
import { canSeeAllHistory } from "@/lib/services/core/notification-center";

export default async function NotificationsLayout({ children }: { children: ReactNode }) {
  const s = await requirePage();
  return (
    <>
      <SubNav
        label="Sections notifications"
        items={[
          { href: "/notifications", label: "Reçues", exact: true },
          { href: "/notifications/preferences", label: "Mes préférences" },
          { href: "/notifications/historique", label: "Historique des envois" },
          ...(canSeeAllHistory(s.ctx) ? [{ href: "/notifications/modeles", label: "Modèles" }] : []),
        ]}
      />
      {children}
    </>
  );
}
