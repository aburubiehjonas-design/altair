/** Produit : types et écritures communs aux blocs de la page (voir `page.tsx`). */
import { formatQuantity } from "@/lib/finance";
import type { getProduct } from "@/lib/services/purchasing/products";
import type { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";

export type Article = NonNullable<Awaited<ReturnType<typeof getProduct>>>["item"];
/** Stock du produit dans l'établissement affiché ; absent sans établissement. */
export type Niveau = Awaited<ReturnType<typeof stockLevels>>[number] | undefined;

export const day = (d: string) => d.split("-").reverse().join("/");
export const dec = (v: string | null) => (v ? formatQuantity(v) : "");
