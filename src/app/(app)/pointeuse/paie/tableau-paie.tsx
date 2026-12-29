/** Préparation de la paie : les heures de chaque salarié. */
import { PhoneTable } from "@/components/ui/phone-table";
import { Hint } from "@/components/ui/hint";
import { daysOf } from "@/lib/team/day-rate";
import { contractKindLabel } from "@/lib/team/hr";
import { absenceShort } from "@/lib/team/planning";
import { Card, buttonClass, tableClass } from "@/components/ui/primitives";
import { StaffSearch, parNom } from "../staff-search";
import { hh, type MoisPaie } from "./paie-commun";
import { SourcesHeures } from "./sources-heures";

type Ligne = MoisPaie["rows"][number];
type Colonnes = { withComp: boolean; withMeals: boolean };

export function TableauPaie({
  p,
  estId,
  month,
  cherche,
}: {
  p: MoisPaie;
  estId: string;
  month: string;
  cherche: string;
}) {
  const rows = parNom(p.rows, cherche);
  // Colonnes vides pour toute l'équipe : dites en une phrase, le tableau respire (C02-204).
  const withComp = p.rows.some((r) => r.split.comp10 + r.split.comp25 > 0),
    withMeals = p.rows.some((r) => r.meals > 0);
  return (
    <Card data-payroll>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Heures en décimal (7,50 = 7 h 30). Source : shift validé, sinon pointage, sinon planning.
          {(!withComp || !withMeals) && (
            <span className="block" data-paie-colonnes-vides>
              {!withComp && !withMeals
                ? "Aucune heure complémentaire ni repas ce mois-ci."
                : withMeals
                  ? "Aucune heure complémentaire ce mois-ci."
                  : "Aucun repas ce mois-ci."}
            </span>
          )}
        </p>
        <Exports estId={estId} month={month} />
      </div>
      <div className="mb-3">
        <StaffSearch
          action="/pointeuse/paie"
          keep={{ e: estId, m: month }}
          q={cherche}
          total={p.rows.length}
          found={rows.length}
        />
      </div>
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Salarié</th>
              <th>Contrat</th>
              <th className="!text-right">Travaillées</th>
              {withComp && <th className="!text-right">Complém. +10 %</th>}
              {withComp && <th className="!text-right">Complém. +25 %</th>}
              <th
                className="!text-right"
                title="Heures majorées prévues au contrat (39 h : 36e à 39e heure), déjà dans le salaire mensuel"
              >
                Majorées du contrat
              </th>
              <th className="!text-right">Sup. +10 %</th>
              <th className="!text-right">Sup. +20 %</th>
              <th className="!text-right">Sup. +50 %</th>
              {withMeals && <th className="!text-right">Repas</th>}
              <th>Absences</th>
              <th>Sources</th>
            </tr>
          </thead>
          <tbody>{rows.map((r) => lignePaie(r, { withComp, withMeals }))}</tbody>
        </PhoneTable>
      </div>
      <DetailsCalcul />
    </Card>
  );
}

function Exports({ estId, month }: { estId: string; month: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <a
        href={`/planning/export-mois?e=${estId}&mois=${month}`}
        target="_blank"
        rel="noopener"
        className={buttonClass("primary", "sm")}
        data-payroll-month-pdf
      >
        Export PDF
      </a>
      <a
        href={`/planning/export-mois?e=${estId}&mois=${month}&format=xlsx`}
        className={buttonClass("secondary", "sm")}
        data-payroll-month-xlsx
      >
        Export Excel
      </a>
      <a
        href={`/pointeuse/paie/export?e=${estId}&m=${month}`}
        className={buttonClass("ghost", "sm")}
        data-payroll-export
      >
        CSV détaillé
      </a>
    </div>
  );
}

/** Une ligne du tableau. Une fonction, pas un composant : `PhoneTable` lit directement ses lignes et ses cellules. */
function lignePaie(r: Ligne, { withComp, withMeals }: Colonnes) {
  return (
    <tr key={r.employee.id} data-payroll-row={r.employee.name}>
      <td className="whitespace-nowrap">
        <span className="font-medium">{r.employee.name}</span>
        <span className="block text-xs text-muted">{r.employee.team}</span>
      </td>
      <td className="whitespace-nowrap text-xs">
        {r.contract ? (
          `${contractKindLabel(r.contract.kind)}${r.contract.inDays ? ` forfait jours${r.dayRate ? ` · ${daysOf(r.dayRate.halves)} j` : ""}` : r.contract.weeklyHours ? ` ${r.contract.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h` : ""}`
        ) : (
          <span className="text-warning">Aucun contrat</span>
        )}
      </td>
      <td className="num text-right font-medium">
        <HeuresTravaillees r={r} />
      </td>
      {withComp && (
        <td className="num text-right" data-vide={r.split.comp10 === 0 || undefined}>
          {hh(r.split.comp10)}
        </td>
      )}
      {withComp && (
        <td className="num text-right" data-vide={r.split.comp25 === 0 || undefined}>
          {hh(r.split.comp25)}
        </td>
      )}
      <td
        className="num text-right text-muted"
        data-vide={r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50 === 0 || undefined}
      >
        {hh(r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50)}
      </td>
      <td className="num text-right" data-vide={r.split.ot10 - r.contractOt.ot10 === 0 || undefined}>
        {hh(r.split.ot10 - r.contractOt.ot10)}
      </td>
      <td className="num text-right" data-vide={r.split.ot20 - r.contractOt.ot20 === 0 || undefined}>
        {hh(r.split.ot20 - r.contractOt.ot20)}
      </td>
      <td className="num text-right" data-vide={(r.split.ot50 - r.contractOt.ot50 === 0 && !r.restMin) || undefined}>
        {hh(r.split.ot50 - r.contractOt.ot50)}
        {r.restMin > 0 && (
          <span className="block text-xs font-normal text-muted">
            + {hh(r.restMin)} converties en repos, soit {hh(r.restCreditMin)} de repos à créditer
          </span>
        )}
      </td>
      {withMeals && (
        <td className="num text-right" data-vide={!r.meals || undefined}>
          {r.meals || "—"}
        </td>
      )}
      <td className="text-xs">
        {Object.entries(r.absences)
          .map(([k, n]) => `${absenceShort(k)} ${String(n).replace(".", ",")} j`)
          .join(" · ") || "—"}
      </td>
      <td className="text-xs text-muted">
        <SourcesHeures r={r} />
      </td>
    </tr>
  );
}

function HeuresTravaillees({ r }: { r: Ligne }) {
  return (
    <>
      {hh(r.workedMin)}
      {(r.nightMin > 0 || r.holidays.length > 0) && (
        <span className="block text-xs font-normal text-muted" data-paie-nuit-feries>
          {[
            r.nightMin > 0 && `dont ${hh(r.nightMin)} de nuit`,
            r.holidays.length > 0 && `${hh(r.holidays.reduce((t, x) => t + x.minutes, 0))} un jour férié`,
          ]
            .filter(Boolean)
            .join(", ")}
        </span>
      )}
      {r.leaveThresholdMin > 0 && (
        <span className="block text-xs font-normal text-muted" data-paie-conges-seuil>
          + {hh(r.leaveThresholdMin)} de congés payés, comptées dans le seuil des heures sup.
        </span>
      )}
      {r.elsewhereMin > 0 && (
        <span className="block text-xs font-normal text-muted">+ {hh(r.elsewhereMin)} ailleurs</span>
      )}
      {r.elsewhereHidden && (
        <span className="block text-xs font-normal text-muted">
          + heures dans un autre établissement (hors de votre périmètre)
        </span>
      )}
      {r.elsewherePendingMin > 0 && (
        <span className="block text-xs font-normal text-muted">
          {hh(r.elsewherePendingMin)} planifiées ailleurs, à valider
        </span>
      )}
    </>
  );
}

function DetailsCalcul() {
  return (
    <>
      <div className="mt-3 flex items-center gap-1.5 text-xs text-muted" data-ot-help>
        Majorations HCR <Hint rule="heures_sup" />
      </div>
      <details className="mt-1 text-xs text-muted">
        <summary className="cursor-pointer">Détails du calcul</summary>
        <p className="mt-1">
          Tranches de la convention HCR : 36e à 39e heure +10 %, 40e à 43e +20 %, au-delà +50 % ; temps partiel : heures
          complémentaires +10 % jusqu&apos;au dixième du contrat, +25 % au-delà. Un jour de congé payé compte dans le
          seuil des heures supplémentaires de la semaine, pour 1/5 de la durée du contrat (Cour de cassation, 10
          septembre 2025, n° 23-14.455). Une semaine faite dans plusieurs établissements de la même société est
          décomptée en entier (« ailleurs ») : les heures majorées reviennent à l&apos;établissement où elles tombent.
          Non traités : contingent annuel, repos compensateur, modulation, cadres au forfait. À faire vérifier par le
          cabinet de paie.
        </p>
      </details>
    </>
  );
}
