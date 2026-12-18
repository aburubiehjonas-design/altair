import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

/**
 * Notifications : la page « Reçues » et les préférences, rangées dans Mon compte (v0.568, demande du porteur). « Historique
 * des envois » et « Modèles » retirés : les anciennes adresses mènent aux préférences.
 */
export default async function NotificationsLayout({ children }: { children: ReactNode }) {
  await requirePage();
  return <>{children}</>;
}
