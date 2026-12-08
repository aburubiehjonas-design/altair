import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

/** Affichage (module Marketing) : réservé aux personnes qui voient le marketing. */
export default async function AffichageLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return <>{children}</>;
}
