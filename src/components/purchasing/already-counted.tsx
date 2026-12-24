import { Alert } from "@/components/ui/primitives";
import { isCalendarDay } from "@/lib/format/date-heure";

/** Livraison d'un jour déjà couvert par un inventaire validé : le stock affiché ne bouge pas, et l'écran dit pourquoi. */
export function AlreadyCounted({ on }: { on: string | undefined }) {
  if (typeof on !== "string" || !isCalendarDay(on)) return null;
  const date = on.split("-").reverse().join("/");
  return (
    <div className="mb-4" data-already-counted>
      <Alert tone="info" title={`Le stock affiché ne change pas : l'inventaire du ${date} compte déjà cette journée.`}>
        Un comptage vaut pour la fin de la journée. Si cette livraison est arrivée après le comptage, elle sera reprise
        au prochain inventaire.
      </Alert>
    </div>
  );
}
