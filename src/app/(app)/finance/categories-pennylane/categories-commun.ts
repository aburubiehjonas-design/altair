/** Page Catégories Pennylane : types, dates et noms de poste communs (voir `page.tsx`). */
import { CATEGORY_TARGETS } from "@/lib/pennylane/categories";
import { pennylaneCategoriesOverview } from "@/lib/services/finance/pennylane-categories";
import { pennylaneMatchReview } from "@/lib/services/finance/pennylane-matches";

export const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
export const targetLabel = (code: string | null) =>
  code ? (CATEGORY_TARGETS.find((t) => t.code === code)?.label ?? code) : "À ranger";

export type Apercu = Awaited<ReturnType<typeof pennylaneCategoriesOverview>>;
export type Rapprochement = Awaited<ReturnType<typeof pennylaneMatchReview>>;
