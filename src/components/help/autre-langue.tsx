import type { Comprise } from "@/lib/search/autre-langue";

/** « We understood: … » : la question a été lue dans la langue de la personne, la réponse reste en français (tour 204). */
export function AutreLangue({ lue }: { lue: Comprise | null }) {
  // Pour un danger, la consigne d'urgence porte déjà sa phrase.
  if (!lue || lue.danger) return null;
  return (
    <p
      className="mb-4 max-w-3xl rounded-2xl border border-border bg-surface px-4 py-3 text-body text-fg shadow-xs"
      lang={lue.langue}
      dir="auto"
      data-autre-langue
    >
      {lue.dit}
    </p>
  );
}
