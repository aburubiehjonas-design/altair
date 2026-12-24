import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import { lateSalesNotice, salesHolesNotice, type LateSales, type SalesHole } from "@/lib/home/late-sales";

/**
 * Ventes pas toutes reçues sur la période : en retard (C19-125) ou absentes plusieurs jours de suite au milieu des ventes
 * (C19-128). Les charges de ces jours comptent déjà. Un chiffre d'affaires repris au comptable couvre le mois entier : rien à dire.
 */
export function LateSalesAlert({
  late,
  holes,
  fromBooks,
  names,
}: {
  late: LateSales[];
  holes: SalesHole[];
  fromBooks: boolean;
  names: ReadonlyMap<string, string>;
}) {
  const lateText = fromBooks ? null : lateSalesNotice(late, names);
  const holesText = fromBooks ? null : salesHolesNotice(holes, names);
  if (!lateText && !holesText) return null;
  const link = (
    <Link href="/ventes" className="font-semibold text-accent hover:underline">
      Importer les ventes
    </Link>
  );
  return (
    <>
      {lateText && (
        <div className="mb-4" data-late-sales>
          <Alert tone="warning" title="Ventes pas toutes reçues : le résultat est sans doute trop bas">
            {lateText} Les charges des jours suivants sont déjà comptées, sans ventes en face. {link}
          </Alert>
        </div>
      )}
      {holesText && (
        <div className="mb-4" data-sales-holes>
          <Alert tone="info" title="Aucune vente reçue plusieurs jours de suite">
            {holesText} Restaurant fermé ces jours-là : rien ne manque. Sinon, le résultat est trop bas. {link}
          </Alert>
        </div>
      )}
    </>
  );
}
