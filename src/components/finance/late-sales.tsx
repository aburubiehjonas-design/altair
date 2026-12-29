import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";
import {
  lateSalesNotice,
  lateStartsNotice,
  salesHolesNotice,
  silentRestaurantsNotice,
  type LateSales,
  type SalesHole,
  type SalesStart,
} from "@/lib/home/late-sales";

/**
 * Ventes pas toutes reçues sur la période : en retard (C19-125) ou absentes plusieurs jours de suite au milieu des ventes
 * (C19-128). Les charges de ces jours comptent déjà. Un chiffre d'affaires repris au comptable couvre le mois entier : rien à dire.
 */
export function LateSalesAlert({
  late,
  holes,
  silent = [],
  fromBooks,
  names,
  effect = "le résultat est sans doute trop bas",
  holesEffect = "le résultat est trop bas",
}: {
  late: LateSales[];
  holes: SalesHole[];
  /** Restaurants du groupe sans aucune vente (C07-231). */
  silent?: string[];
  fromBooks: boolean;
  names: ReadonlyMap<string, string>;
  /** Ce que les ventes manquantes faussent sur cette page. */
  effect?: string;
  holesEffect?: string;
}) {
  const lateText = fromBooks ? null : lateSalesNotice(late, names);
  const holesText = fromBooks ? null : salesHolesNotice(holes, names);
  const silentText = fromBooks ? null : silentRestaurantsNotice(silent, names);
  if (!lateText && !holesText && !silentText) return null;
  const link = (
    <LienIci href="/ventes" className="font-semibold text-accent hover:underline">
      Importer les ventes
    </LienIci>
  );
  return (
    <>
      {lateText && (
        <div className="mb-4" data-late-sales>
          <Alert tone="warning" title={`Ventes pas toutes reçues : ${effect}`}>
            {lateText} Les charges connues des jours suivants comptent déjà, sans ventes en face. {link}
          </Alert>
        </div>
      )}
      {holesText && (
        <div className="mb-4" data-sales-holes>
          <Alert tone="info" title="Aucune vente reçue plusieurs jours de suite">
            {holesText} Restaurant fermé ces jours-là : rien ne manque. Sinon, {holesEffect}. {link}
          </Alert>
        </div>
      )}
      {silentText && (
        <div className="mb-4" data-silent-restaurants>
          <Alert
            tone="info"
            title={
              silent.length > 1 ? "Des restaurants sans vente dans ce total" : "Un restaurant sans vente dans ce total"
            }
          >
            {silentText} Pas encore ouvert : rien ne manque. {link}
          </Alert>
        </div>
      )}
    </>
  );
}

/** Les ventes de l'année comparée ne commencent qu'en cours de période (C19-295) : l'écart affiché ne mesure que l'ouverture. */
export function LateStartsAlert({
  starts,
  label,
  names,
}: {
  starts: SalesStart[];
  label: string | undefined;
  names: ReadonlyMap<string, string>;
}) {
  const text = lateStartsNotice(starts, names);
  if (!text) return null;
  return (
    <div className="mb-4" data-late-starts>
      <Alert tone="info" title={`Comparaison incomplète avec ${label ?? "l'an dernier"}`}>
        {text}
      </Alert>
    </div>
  );
}
