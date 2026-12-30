/** Détail des congés : jours acquis mois par mois sur une période. */
import { PhoneTable } from "@/components/ui/phone-table";
import { fmtDays, isNegative } from "@/lib/team/leave";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { fr, monthLabel, type Compteurs } from "./conges-commun";

export function PeriodeAcquisition({ p }: { p: Compteurs["periods"][number] }) {
  // Sans arrêt ni congé sans solde, la colonne « Jours réduits » ne porterait que des tirets (C02-206).
  const reduced = p.months.some((m) => m.reducedDays !== null && m.reducedDays !== "0.00");
  // Absent pour qui ne lit pas les motifs d'absence : un arrêt maladie s'y devinerait (C12-142).
  const retained = p.months.every((m) => m.eligibleDays !== null);
  // Une période close se résume à ses totaux ; ses mois restent à un geste (C02-230).
  const mois = (
    <div className="overflow-x-auto">
      <PhoneTable className={tableClass}>
        <thead>
          <tr>
            <th>Mois</th>
            {retained && <th>Jours retenus</th>}
            {reduced && <th>Jours réduits</th>}
            <th>Acquis</th>
          </tr>
        </thead>
        <tbody>
          {p.months.map((m) => (
            <tr key={m.month}>
              <td>{monthLabel(m.month)}</td>
              {retained && (
                <td className="tabular-nums">
                  {m.eligibleDays?.replace(/\.00$/, "").replace(".", ",") ?? "—"} / {m.days}
                </td>
              )}
              {reduced && (
                <td className="tabular-nums">
                  {!m.reducedDays || m.reducedDays === "0.00"
                    ? "—"
                    : m.reducedDays.replace(/\.00$/, "").replace(".", ",")}
                </td>
              )}
              <td className="tabular-nums">{fmtDays(m.acquired)}</td>
            </tr>
          ))}
          {!p.months.length && (
            <tr>
              <td colSpan={3} className="text-muted">
                Aucun mois terminé couvert par un contrat.
              </td>
            </tr>
          )}
        </tbody>
      </PhoneTable>
    </div>
  );
  return (
    <Card>
      <CardTitle hint={p.closed ? "période close" : "période en cours"}>
        Acquisition du {fr(p.start)} au {fr(p.end)}
      </CardTitle>
      {p.closed ? (
        <details>
          <summary className="cursor-pointer text-sm text-muted">Mois par mois ({p.months.length})</summary>
          <div className="mt-2">{mois}</div>
        </details>
      ) : (
        mois
      )}
      <ul className="mt-3 space-y-1 text-sm">
        <li>
          Acquis sur la période : <strong>{fmtDays(p.acquired)}</strong>
          {p.rounded && <> (calcul {fmtDays(p.acquiredRaw)}, arrondi à l&apos;entier supérieur)</>}
          {p.capped && <> (plafonné)</>}
          {p.adjustmentsCur !== "0.00" && <> dont reprises {fmtDays(p.adjustmentsCur)}</>}
        </li>
        {p.keptByWeeks !== "0.00" && (
          <li>
            Absences non payées : {fmtDays(p.keptByWeeks)} gardés, car quatre semaines travaillées comptent pour un mois
            (Code du travail, art. L3141-4). Ils sont déjà comptés dans l&apos;acquis.
          </li>
        )}
        <li>
          Solde N-1 disponible pendant la période : {fmtDays(p.availablePrev)}
          {p.adjustmentsPrev !== "0.00" && <> dont reprises {fmtDays(p.adjustmentsPrev)}</>}
        </li>
        <li>
          CP pris : {fmtDays(p.takenFromPrev)} sur N-1, {fmtDays(p.takenFromCur)} sur N
        </li>
        {p.closed && (
          <li>
            Reporté sur la période suivante :{" "}
            <strong className={cn(isNegative(p.carriedOut) && "text-danger")}>{fmtDays(p.carriedOut)}</strong>{" "}
            <span className="text-xs text-muted">
              (un reliquat non pris au 31 mai est en principe perdu, sauf report : à valider)
            </span>
          </li>
        )}
      </ul>
    </Card>
  );
}
