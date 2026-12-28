import { temperatureTapee } from "@/lib/haccp/offline-queue";
import { virguleOubliee } from "@/lib/haccp/virgule-oubliee";

/** Froid négatif : le « − » est attendu d'office. */
export const plageNegative = (max: string | null | undefined) => !!max && temperatureTapee(max) <= 0;

/**
 * Signe ou virgule oubliés, dits sous le champ avant qu'un écart s'ouvre ou qu'une livraison soit refusée (tours 154 et 155).
 * Aide à l'écran seulement : la valeur n'est jamais changée toute seule.
 */
export function AideTemperature({ value, min, max }: { value: string; min: string | null; max: string | null }) {
  const t = temperatureTapee(value);
  if (!value || Number.isNaN(t)) return null;
  const classe = "mt-2 text-sm font-medium text-warning";
  if (plageNegative(max) && !/^[-−]/.test(value))
    return (
      <p className={classe} data-temp-sign-hint>
        Température positive pour un froid négatif&nbsp;? Touchez ± pour la passer en «&nbsp;−&nbsp;».
      </p>
    );
  const virgule = virguleOubliee(value, min, max);
  return virgule ? (
    <p className={classe} data-temp-virgule>
      {value}&nbsp;°C&nbsp;? Si l&apos;afficheur indique {virgule}, ajoutez la virgule.
    </p>
  ) : null;
}
