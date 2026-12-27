/** Détail des congés : absences comptées et repos compensateur. */
import { CP_NOT_ACCRUING, cpDayValue, fmtDays, fmtRestHours } from "@/lib/team/leave";
import { absenceLabel } from "@/lib/team/planning";
import { HIDDEN_ABSENCE } from "@/lib/team/absence-privacy";
import { Card, CardTitle } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import { fr, partLabel, type Compteurs, type Detail } from "./conges-commun";

export function AbsencesComptees({
  leaves,
  unit,
  today,
}: {
  leaves: Detail["leaves"];
  unit: Compteurs["unit"];
  today: string;
}) {
  return (
    <Card>
      <CardTitle hint="d'après le planning (demandes acceptées comprises)">Congés et absences comptés</CardTitle>
      {!leaves.length ? (
        <p className="text-sm text-muted">
          Aucun congé payé, repos compensateur, arrêt maladie ni absence sans droit à congés payés au planning sur les
          deux dernières périodes.
        </p>
      ) : (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
          {leaves.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>
                {fr(a.date)} · {absenceLabel(a.kind)}
                {partLabel(a.part)}
              </span>
              <span className="text-xs text-muted">
                {a.kind === "conge_paye"
                  ? cpDayValue(a, unit).isZero()
                    ? "non décompté (jour non ouvrable)"
                    : `${fmtDays(cpDayValue(a, unit).toFixed(2))}${a.date > today ? " · à venir" : ""}`
                  : a.kind === "recuperation"
                    ? "repos compensateur"
                    : CP_NOT_ACCRUING.has(a.kind)
                      ? "n'ouvre pas de congés payés"
                      : (a.kind as string) === HIDDEN_ABSENCE
                        ? "motif réservé à la direction et aux RH"
                        : "acquisition réduite (2 j/mois)"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ReposCompensateur({ rc }: { rc: Detail["row"]["rc"] }) {
  const restShown = rc.shown || rc.upcomingMin > 0 || rc.missingContractDays > 0;
  return (
    <Card>
      <CardTitle
        hint={rc.enabled ? "heures sup converties en repos" : restShown ? "heures sup payées (réglage)" : undefined}
      >
        Repos compensateur
      </CardTitle>
      {!restShown ? (
        <p className="text-sm text-muted" data-repos-sans-objet>
          Aucun repos à compter : les heures supplémentaires sont payées dans ce restaurant.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <p>
            Acquis
            <br />
            <strong className="tabular-nums">{fmtRestHours(rc.acquiredMin)}</strong>
          </p>
          <p>
            Reprises
            <br />
            <strong className="tabular-nums">{fmtRestHours(rc.adjustmentsMin)}</strong>
          </p>
          <p>
            Pris
            <br />
            <strong className="tabular-nums">{fmtRestHours(rc.takenMin)}</strong>
          </p>
          <p>
            Solde
            <br />
            <strong className={cn("tabular-nums", rc.balanceMin < 0 && "text-danger")}>
              {fmtRestHours(rc.balanceMin)}
            </strong>
            {rc.upcomingMin > 0 && (
              <span className="block text-xs text-muted">{fmtRestHours(rc.upcomingMin)} posées à venir</span>
            )}
          </p>
        </div>
      )}
      {rc.missingContractDays > 0 && (
        <p className="mt-2 text-xs text-warning">
          {pluriel(rc.missingContractDays, "jour")} de repos compensateur sans durée hebdomadaire au contrat : non
          décomptés (Donnée manquante).
        </p>
      )}
      {rc.weeks.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted">Semaines créditées ({rc.weeks.length})</summary>
          <ul className="mt-2 divide-y divide-border">
            {rc.weeks
              .slice()
              .reverse()
              .map((w) => (
                <li key={w.monday} className="flex justify-between py-1">
                  <span>
                    Semaine du {fr(w.monday)} · {fmtRestHours(w.workedMin)} travaillées
                  </span>
                  <span className="tabular-nums">+{fmtRestHours(w.creditMin)}</span>
                </li>
              ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
