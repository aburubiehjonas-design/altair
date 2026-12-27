/** Ma fiche Google : vues par mois et recherches des clients. */
import { Card, CardTitle } from "@/components/ui/primitives";
import { nombre } from "@/lib/format/nombre";
import { frDate, mLabel, mLong, type Fiche } from "./fiche-commun";

export function VuesParMois({ f }: { f: Fiche }) {
  const maxMonth = Math.max(1, ...f.months.map((m) => m.maps + m.search));
  return (
    <Card data-fiche-months>
      <CardTitle hint="Vues de la fiche par mois : sur Google Maps et dans la recherche Google.">
        Vues par mois
      </CardTitle>
      {!f.months.length ? (
        <p className="text-sm text-muted">Donnée manquante : {f.missingReason}</p>
      ) : (
        <>
          <div className="flex h-44 items-end gap-1.5 overflow-x-auto overflow-y-hidden">
            {f.months.map((x) => (
              <div
                key={x.month}
                className="flex min-w-10 flex-1 flex-col items-center gap-1"
                title={`${mLong(x.month)} : ${nombre(x.maps)} sur Maps, ${nombre(x.search)} en recherche`}
              >
                <div className="flex w-full max-w-10 flex-col justify-end" style={{ height: "8rem" }}>
                  <div
                    className="w-full rounded-t bg-accent/45"
                    style={{ height: `${(x.search / maxMonth) * 100}%` }}
                  />
                  <div className="w-full bg-accent" style={{ height: `${(x.maps / maxMonth) * 100}%` }} />
                </div>
                <span className="num text-xs font-semibold">{nombre(x.maps + x.search)}</span>
                <span className="text-xs text-muted">{mLabel(x.month)}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            <span>
              <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-accent align-middle" />
              Google Maps
            </span>
            <span>
              <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-accent/45 align-middle" />
              Recherche Google
            </span>
            <span>Dernier mois : jusqu&apos;au {frDate(f.perfEnd!)}.</span>
          </p>
        </>
      )}
    </Card>
  );
}

export function Recherches({ f }: { f: Fiche }) {
  const maxKw = Math.max(1, ...f.keywords.map((k) => k.count ?? k.below ?? 0));
  return (
    <Card data-fiche-keywords>
      <CardTitle
        hint={
          f.keywordsMonth
            ? `Recherches de ${mLong(f.keywordsMonth)} qui ont affiché votre fiche. Google masque le chiffre exact sous un seuil (« moins de … »).`
            : "Recherches qui ont affiché votre fiche."
        }
      >
        Ce que les gens tapent
      </CardTitle>
      {!f.keywords.length ? (
        <p className="text-sm text-muted">
          Donnée manquante : {f.insights ? "Google n'a pas renvoyé de recherches." : f.missingReason}
        </p>
      ) : (
        <ul className="space-y-2">
          {f.keywords.map((k) => (
            <li key={k.keyword} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-sm">
              <div>
                <p className="truncate">{k.keyword}</p>
                <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                  <div
                    className="h-1.5 rounded-full bg-accent"
                    style={{ width: `${((k.count ?? k.below ?? 0) / maxKw) * 100}%` }}
                  />
                </div>
              </div>
              <span className="num text-xs font-semibold">
                {k.count !== null ? k.count.toLocaleString("fr-FR") : `moins de ${k.below}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
