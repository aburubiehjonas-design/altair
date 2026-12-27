/** Ma fiche Google : avis du mois, note suivante et répartition des notes. */
import { notesEtHeures } from "@/lib/format/espaces";
import { formatFigure } from "@/components/finance/figure";
import { Card, CardTitle } from "@/components/ui/primitives";
import { nombre } from "@/lib/format/nombre";
import { dec, fmtAt, mLong, type Fiche } from "./fiche-commun";

export function AvisDuMois({ f }: { f: Fiche }) {
  const m = f.month;
  return (
    <Card data-fiche-month>
      <CardTitle hint={`Avis Google enregistrés dans ALTAIR. À la même date le mois dernier : ${m.previousSameDay}.`}>
        Avis reçus ce mois-ci
      </CardTitle>
      <div className="flex items-end gap-6">
        <div>
          <p className="text-xs text-muted">{mLong(m.month)}</p>
          <p className="num text-4xl font-bold" data-value>
            {formatFigure(f.monthFigure)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">Mois dernier (entier)</p>
          <p className="num text-2xl font-semibold text-muted">{formatFigure(f.prevFigure)}</p>
        </div>
      </div>
      <p className="mt-3 text-sm" data-fiche-ahead>
        {m.ahead > 0 ? (
          <span className="font-semibold text-success">
            {m.ahead} avis de plus qu&apos;à la même date le mois dernier.
          </span>
        ) : m.ahead < 0 ? (
          <span className="font-semibold text-danger">
            {-m.ahead} avis de moins qu&apos;à la même date le mois dernier.
          </span>
        ) : (
          <span className="text-muted">Autant d&apos;avis qu&apos;à la même date le mois dernier.</span>
        )}
      </p>
    </Card>
  );
}

export function VersNoteSuivante({ f }: { f: Fiche }) {
  const { rating, counter: c } = f;
  return (
    <Card data-fiche-counter>
      <CardTitle hint="Estimation : si tous les prochains avis sont des 5 ★. Un avis 5 ★ fait baisser le compteur, un avis faible le fait remonter.">
        {c ? `Vers la note ${dec(c.next)}` : "Vers la note suivante"}
      </CardTitle>
      {!rating ? (
        <p className="text-sm text-muted">Donnée manquante : aucun avis Google enregistré.</p>
      ) : !c ? (
        <p className="text-sm font-semibold text-success">Note maximale atteinte : 5,0.</p>
      ) : (
        <>
          <p className="flex items-baseline gap-2">
            <span className="num text-4xl font-bold" data-value>
              {nombre(c.needed)}
            </span>
            <span className="text-sm text-muted">avis 5 ★ à obtenir</span>
          </p>
          {c.change !== null && (
            <p className="mt-2 text-sm" data-fiche-counter-change>
              {c.change < 0 ? (
                <span className="font-semibold text-success">
                  ↓ {nombre(-c.change)} depuis le 1er du mois (il en fallait {nombre(c.atMonthStart!)}).
                </span>
              ) : c.change > 0 ? (
                <span className="font-semibold text-danger">
                  ↑ {nombre(c.change)} depuis le 1er du mois
                  {c.atMonthStart ? ` (il en fallait ${nombre(c.atMonthStart)})` : ""} : un avis faible l&apos;a fait
                  remonter.
                </span>
              ) : (
                <span className="text-muted">Inchangé depuis le 1er du mois.</span>
              )}
            </p>
          )}
          <p className="mt-2 text-xs text-muted">
            Note exacte {rating.average.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}{" "}
            sur {nombre(rating.total)} avis
            {rating.source === "google" ? ` (relevée chez Google le ${fmtAt(rating.at!)})` : " (avis lus par ALTAIR)"}.
            {c.monthsAtPace !== null
              ? notesEtHeures(
                  ` À votre rythme (${c.fivePerMonth} avis 5 ★ sur 30 jours) : environ ${c.monthsAtPace} mois.`,
                )
              : ""}
          </p>
        </>
      )}
    </Card>
  );
}

export function RepartitionNotes({ f }: { f: Fiche }) {
  const maxStar = Math.max(1, ...f.stars.map((x) => x.count));
  return (
    <Card data-fiche-stars>
      <CardTitle
        hint={`Avis Google des 12 derniers mois enregistrés dans ALTAIR (${nombre(f.starsCount)}). ${f.responseRate.label} : ${f.responseRate.value === null ? "Donnée manquante" : formatFigure(f.responseRate)}.`}
      >
        Répartition des notes
      </CardTitle>
      {!f.starsCount ? (
        <p className="text-sm text-muted">Donnée manquante : aucun avis Google enregistré.</p>
      ) : (
        <ul className="space-y-1.5">
          {f.stars.map((x) => (
            <li key={x.stars} className="grid grid-cols-[2.5rem_1fr_3rem] items-center gap-2 text-sm">
              <span className="text-muted">{x.stars} ★</span>
              <div className="h-2 rounded-full bg-surface-2">
                <div className="h-2 rounded-full bg-accent" style={{ width: `${(x.count / maxStar) * 100}%` }} />
              </div>
              <span className="num text-right text-xs">{nombre(x.count)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
