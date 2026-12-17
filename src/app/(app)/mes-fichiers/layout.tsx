import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

/** Mes fichiers (module Marketing) : réservé aux personnes qui voient le marketing. */
export default async function MesFichiersLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return <>{children}</>;
}
