/** Fiche technique : types et écritures communs aux blocs de la page (voir `page.tsx`). */
import { D, PORTION_UNIT } from "@/lib/finance";
import type { getRecipe } from "@/lib/services/purchasing/recipes";

export type Donnees = NonNullable<Awaited<ReturnType<typeof getRecipe>>>;
export type Recette = Donnees["recipe"];
export type Cout = Donnees["cost"];

export const day = (d: string) => d.split("-").reverse().join("/");
export const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",").replace(/^-/, "−")} %`;
export const unitLabel = (u: string, q: string) => (u === PORTION_UNIT ? (new D(q).gt(1) ? "portions" : "portion") : u);
