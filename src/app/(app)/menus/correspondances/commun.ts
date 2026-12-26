/** Ventes ↔ fiches : date, styles et types communs aux blocs de la page (voir `page.tsx`). */
import type { listProductMappings, listSoldProducts } from "@/lib/services/purchasing/sales-recipes";

export type Vendus = Awaited<ReturnType<typeof listSoldProducts>>;
export type Correspondances = Awaited<ReturnType<typeof listProductMappings>>;
/** Fiche proposée dans la liste de choix. */
export type Fiche = { id: string; name: string };

export const day = (d: string) => d.split("-").reverse().join("/");
export const input = "h-8 rounded-btn border border-border px-2 text-xs text-fg";
export const small =
  "inline-flex h-8 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
