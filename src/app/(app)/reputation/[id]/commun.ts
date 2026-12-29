/** Avis client : types, boutons et date communs aux blocs de la page (voir `page.tsx`). */
import type { getReview } from "@/lib/services/marketing/reputation-lecture";
import type { publicationsFor } from "@/lib/services/marketing/avis-auto-actions";

export type Fiche = Awaited<ReturnType<typeof getReview>>;
/** Réponse prévue, envoyée ou annulée sur Google. */
export type Publication = Awaited<ReturnType<typeof publicationsFor>> extends Map<string, infer P> ? P : never;

export const btn =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9";
export const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10";
export const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
