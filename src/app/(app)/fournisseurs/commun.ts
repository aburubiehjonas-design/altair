/** Fournisseurs : types et délai communs aux vues de la page (voir `page.tsx`). */
import type { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import type { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";

export type SupplierRow = Awaited<ReturnType<typeof listSuppliers>>[number];
export type Logos = Awaited<ReturnType<typeof suppliersWithLogo>>;

/** « J/J+1 · 14 h » : délai entre la commande et la livraison, et heure limite. */
export const rhythm = (lead: number | null, cutoff: string | null) => {
  const l = Math.max(0, lead ?? 1);
  return `${l === 0 ? "Jour même" : `J+${l}`}${cutoff ? ` · avant ${cutoff.replace(":", " h ")}`.replace(/ h 00$/, " h") : ""}`;
};
