/** Prix d'un article : date et type communs aux blocs de la page (voir `page.tsx`). */
import type { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";

export type Comparaison = NonNullable<Awaited<ReturnType<typeof offerComparison>>>;

export const day = (d: string) => d.split("-").reverse().join("/");
