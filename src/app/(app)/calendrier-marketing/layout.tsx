import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

/** Calendrier marketing (module Marketing) : réservé aux personnes qui voient le marketing. */
export default async function CalendrierMarketingLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return <>{children}</>;
}
