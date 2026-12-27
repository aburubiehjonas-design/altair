/** Détail des congés : jours fériés dus et repos du travail de nuit (convention HCR, art. 11 et 12). */
import { fmtRestHours } from "@/lib/team/leave";
import {
  GUARANTEED_HOLIDAYS,
  HOLIDAY_STATES,
  NIGHT_FLAT_DAYS,
  halvesText,
  holidayCatchUpEnd,
  holidayGapText,
  type HolidayYear,
} from "@/lib/team/holiday-rights";
import { Card, CardTitle } from "@/components/ui/primitives";
import { fr, type Detail } from "./conges-commun";

function Annee({ y, over, today }: { y: HolidayYear; over: boolean; today: string }) {
  const gap = holidayGapText(y.unknown);
  return (
    <div data-feries={y.year}>
      <p className="text-sm">
        <strong>{y.year}</strong> ·{" "}
        {y.dueHalves > 0 ? (
          <>
            <strong className="tabular-nums">{halvesText(y.dueHalves)}</strong>{" "}
            {over && today > holidayCatchUpEnd(y.year) ? "à payer" : "à rendre en repos ou à payer"}
            {over &&
              (today <= holidayCatchUpEnd(y.year)
                ? `, repos avant le ${fr(holidayCatchUpEnd(y.year))}`
                : ` : le délai pour les prendre en repos est passé depuis le ${fr(holidayCatchUpEnd(y.year))}`)}
          </>
        ) : (
          (gap ?? "rien à rendre à ce jour")
        )}
        {y.dueHalves > 0 && gap && ` · ${gap}`}
      </p>
      <p className="text-xs text-muted">
        {y.unknown === y.days.length ? "Donnée manquante" : `${y.worked} travaillé${y.worked > 1 ? "s" : ""}`}
        {y.topUp ? ` · ${y.topUp} de plus pour arriver aux ${GUARANTEED_HOLIDAYS} garantis` : ""}
        {y.takenHalves > 0 ? ` · ${halvesText(y.takenHalves)} déjà récupéré${y.takenHalves >= 4 ? "s" : ""}` : ""}
      </p>
      <details className="mt-1 text-sm">
        <summary className="cursor-pointer text-muted">Détail des jours ({y.days.length})</summary>
        <ul className="mt-1 divide-y divide-border">
          {y.days.map((d) => (
            <li key={d.date} className="flex flex-wrap justify-between gap-x-3 py-1">
              <span>
                {fr(d.date)} · {d.label}
              </span>
              <span className="text-xs text-muted">{HOLIDAY_STATES[d.state]}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function FeriesDus({ holidays, today }: { holidays: Detail["holidays"]; today: string }) {
  const years = holidays ? [holidays.current, holidays.previous].filter((y) => y.days.length) : [];
  return (
    <div id="feries" className="scroll-mt-24">
      <Card>
        <CardTitle hint="d'après le planning et les heures">Jours fériés</CardTitle>
        {!years.length ? (
          <p className="text-sm text-muted">
            Aucun droit compté : il commence après un an d&apos;ancienneté. Un contrat saisonnier a un droit au prorata,
            à voir avec le cabinet de paie.
          </p>
        ) : (
          <div className="space-y-3">
            {years.map((y) => (
              <Annee key={y.year} y={y} over={y !== holidays?.current} today={today} />
            ))}
            <p className="text-xs text-muted">
              Convention HCR, art. 11 : un férié travaillé donne un jour de repos ou de paie en plus, et{" "}
              {GUARANTEED_HOLIDAYS} fériés sont garantis chaque année, vérifiés une fois l&apos;année finie. Le 1er mai
              est à part : travaillé, il est payé double. La journée de solidarité, si elle a été faite un férié, ne
              donne rien en plus. ALTAIR ne sait pas ce qui a déjà été payé sur un bulletin.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}

export function TravailDeNuit({ night }: { night: Detail["night"] }) {
  return (
    <Card>
      <CardTitle hint="de 22 h à 7 h">Travail de nuit en {night.year}</CardTitle>
      {!night.nightWorker ? (
        <p className="text-sm text-muted" data-nuit>
          {night.nightMin > 0
            ? `${fmtRestHours(night.nightMin)} de nuit. Pas de repos dû : il faut 280 h dans l'année, ou au moins deux nuits de 3 h dans la plupart des semaines d'un trimestre.`
            : "Aucune heure de nuit cette année."}
        </p>
      ) : (
        <div className="space-y-2 text-sm" data-nuit>
          <p>
            <strong className="tabular-nums">{fmtRestHours(night.nightMin)}</strong> de nuit ·{" "}
            <strong className="tabular-nums">
              {night.flat ? `${NIGHT_FLAT_DAYS} jours` : fmtRestHours(night.restMin)}
            </strong>{" "}
            de repos {night.flat ? "pour l'année" : "gagné"} · {halvesText(night.takenHalves)} posé
            {night.takenHalves >= 4 ? "s" : ""}
          </p>
          <ul className="divide-y divide-border text-xs text-muted">
            {night.quarters
              .filter((q) => q.nightMin > 0)
              .map((q) => (
                <li key={q.quarter} className="flex justify-between py-1">
                  <span>Trimestre {q.quarter}</span>
                  <span className="tabular-nums">
                    {fmtRestHours(q.nightMin)} de nuit, {fmtRestHours(q.restMin)} de repos
                  </span>
                </li>
              ))}
          </ul>
          <p className="text-xs text-muted">
            Convention HCR, art. 12 : 1 % de repos par heure de nuit, ou 2 jours par an pour un temps plein présent
            toute l&apos;année. À poser au planning avec « Repos compensateur de nuit ».
          </p>
        </div>
      )}
    </Card>
  );
}
