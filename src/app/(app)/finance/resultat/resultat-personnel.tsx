import { PhoneTable } from "@/components/ui/phone-table";
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { Money, fmtPayrollHours, formatEUR } from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, buttonClass, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { resultDoubleCountAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import type { ResultData } from "./resultat-donnees";

/** Masse salariale estimée : chiffres, méthode et détail par salarié. */
export function PayrollSection({
  canPayrollSettings,
  empName,
  estName,
  payrollInjected,
  r,
  scope,
}: {
  canPayrollSettings: ResultData["canPayrollSettings"];
  empName: ResultData["empName"];
  estName: ResultData["estName"];
  payrollInjected: ResultData["payrollInjected"];
  r: ResultData["r"];
  scope: ResultData["scope"];
}) {
  return (
    <section className="mt-6" aria-label="Masse salariale estimée" data-section="payroll">
      <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <FigureCard compact figure={r.payrollGross} />
        <FigureCard compact figure={r.payrollLoaded} />
        <FigureCard compact figure={r.payrollChargesHt} />
        <FigureCard compact figure={r.laborCostRatio} />
      </div>
      {r.payrollLoaded.value === null && r.payrollChargesHt.value !== null && (
        <p className="mt-2 text-xs text-muted" data-payroll-source="charges">
          Pas de masse salariale estimée par les heures sur la période (aucun planning ni pointage valorisé) : le coût
          du personnel ({r.laborCostRatio.value ? `${r.laborCostRatio.value.replace(".", ",")} %` : "—"} du CA) est
          calculé sur les charges « salaires et cotisations » ({formatEUR(Money.of(r.payrollChargesHt.value))}), saisies
          ou lues dans Pennylane.
        </p>
      )}
      <div className="mt-4">
        <Alert
          tone={payrollInjected && r.payrollMethod.detail.every((d) => d.reliability !== "low") ? "info" : "warning"}
          title="Méthode de la masse salariale"
        >
          <p className="mb-2 text-xs">
            {r.payrollMethod.label.replace(/\.$/, "")}. Estimation de gestion : ne remplace ni les bulletins de paie
            (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.
          </p>
          <ul className="list-disc space-y-2 pl-4">
            {r.payrollMethod.detail.map((d) => (
              <li key={d.establishmentId} data-payroll-est={d.establishmentId}>
                {scope.establishmentIds.length > 1 && <strong>{estName.get(d.establishmentId)} : </strong>}
                {d.confidential ? (
                  <>
                    Heures et montants non communiqués : moins de deux salariés ont des heures valorisées, ils
                    révéleraient un salaire individuel (droit « Équipe » requis).
                  </>
                ) : (
                  <>
                    Heures retenues : {fmtPayrollHours(d.hours.validated)} validées, {fmtPayrollHours(d.hours.clock)}{" "}
                    pointées, {fmtPayrollHours(d.hours.planning)} au planning publié.
                  </>
                )}
                {d.draftMinutes > 0 && (
                  <span className="block text-xs">
                    {fmtPayrollHours(d.draftMinutes)} planifiées dans une semaine non publiée : non comptées.
                  </span>
                )}
                {d.pendingClock > 0 && (
                  <span className="block text-xs text-warning">
                    {pluriel(d.pendingClock, "pointage")} à valider ignoré{d.pendingClock > 1 ? "s" : ""}.
                  </span>
                )}
                {d.missingRate.length > 0 && (
                  <span className="block text-xs text-warning">
                    Sans taux horaire (Donnée manquante) :{" "}
                    {empName.size
                      ? d.missingRate
                          .map((m) => `${empName.get(m.employeeId) ?? "Salarié"} (${fmtPayrollHours(m.minutes)})`)
                          .join(", ")
                      : `${pluriel(d.missingRate.length, "salarié")}`}
                    .
                  </span>
                )}
                {d.coefficient.value !== null ? (
                  <span className="block text-xs">
                    Coefficient de charges patronales : {d.coefficient.value.replace(".", ",")} % — à valider par
                    l&apos;expert-comptable{d.chargeRate?.sourceNote ? ` (${d.chargeRate.sourceNote})` : ""}.
                  </span>
                ) : (
                  <span className="block text-xs text-warning">
                    Coefficient de charges patronales : Donnée manquante — à renseigner
                    {canPayrollSettings && (
                      <>
                        {" "}
                        dans{" "}
                        <Link
                          className="text-accent hover:underline"
                          href={`/finance/masse-salariale?e=${d.establishmentId}`}
                        >
                          Finance › Masse salariale
                        </Link>
                      </>
                    )}
                    .
                  </span>
                )}
                {d.overtime.complementary + d.overtime.ot10 + d.overtime.ot20 + d.overtime.ot50 > 0 && (
                  <span className="block text-xs">
                    Heures majorées (valorisées) :{" "}
                    {[
                      d.overtime.comp10 && `${fmtPayrollHours(d.overtime.comp10)} complémentaires à +10 %`,
                      d.overtime.comp25 && `${fmtPayrollHours(d.overtime.comp25)} complémentaires à +25 %`,
                      d.overtime.ot10 && `${fmtPayrollHours(d.overtime.ot10)} à +10 %`,
                      d.overtime.ot20 && `${fmtPayrollHours(d.overtime.ot20)} à +20 %`,
                      d.overtime.ot50 && `${fmtPayrollHours(d.overtime.ot50)} à +50 %`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    .
                  </span>
                )}
                {d.replacedDays.length > 0 && (
                  <span className="block text-xs">
                    {pluriel(d.replacedDays.length, "jour remplacé")} par une charge « salaires et cotisations » saisie.
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      </div>
      {r.payrollDetail && r.payrollDetail.length > 0 && (
        <details
          className="mt-4 rounded-xl border border-border bg-surface-2/60 px-4 py-3"
          data-section="payroll-detail"
        >
          <summary className="cursor-pointer text-sm font-medium">
            Détail par salarié (brut des heures seules, hors majorations, primes, congés payés et charges)
          </summary>
          <div className="mt-2 overflow-x-auto">
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th>Salarié</th>
                  {scope.establishmentIds.length > 1 && <th>Établissement</th>}
                  <th className="text-right">Heures</th>
                  <th className="text-right">Brut estimé</th>
                  <th>Taux</th>
                </tr>
              </thead>
              <tbody>
                {r.payrollDetail.map((d) => (
                  <tr key={`${d.establishmentId}-${d.employeeId}`}>
                    <td>{d.name ?? "Salarié"}</td>
                    {scope.establishmentIds.length > 1 && <td className="text-xs">{estName.get(d.establishmentId)}</td>}
                    <td className="num text-right">{fmtPayrollHours(d.minutes)}</td>
                    <td className="num text-right">
                      {d.grossHt ? formatEUR(Money.of(d.grossHt)) : "Donnée manquante"}
                      {d.missingMinutes > 0 && d.grossHt && (
                        <span className="block text-xs text-warning">
                          {fmtPayrollHours(d.missingMinutes)} sans taux
                        </span>
                      )}
                    </td>
                    <td className="text-xs">
                      {d.rateMethod === "hourly"
                        ? "Taux horaire du contrat"
                        : d.rateMethod === "monthly_converted"
                          ? "Salaire mensuel converti"
                          : "Donnée manquante"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        </details>
      )}
    </section>
  );
}

/** Salaires saisis les jours où ALTAIR les estime aussi. */
export function PayrollOverlapCard({
  canDecide,
  estName,
  expenseLabel,
  r,
  scope,
}: {
  canDecide: ResultData["canDecide"];
  estName: ResultData["estName"];
  expenseLabel: ResultData["expenseLabel"];
  r: ResultData["r"];
  scope: ResultData["scope"];
}) {
  return (
    <Card className="mt-6" data-section="payroll-overlap">
      <CardTitle hint="Ces jours-là, vous avez saisi des salaires et ALTAIR les estime aussi. Par défaut, votre saisie remplace l'estimation. Une charge prévisionnelle ne compte que pour les semaines sans heures estimées ajoutées. Rien n'est supprimé et chaque choix est gardé.">
        Charges de personnel remplacées ou exclues
      </CardTitle>
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Charge</th>
              <th className="text-right">HT sur la période</th>
              <th>Traitement</th>
              {canDecide && (
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {r.payrollOverlaps.map((o) => (
              <tr
                key={o.expenseId}
                data-overlap={o.replaced ? "replaced" : o.partial ? "partial" : o.excluded ? "excluded" : "kept"}
              >
                <td>
                  <p className="font-medium">{o.label ?? expenseLabel.get(o.expenseId) ?? "Charge"}</p>
                  <p className="text-xs text-muted">
                    Salaires et cotisations
                    {scope.establishmentIds.length > 1 ? ` · ${estName.get(o.establishmentId)}` : ""}
                  </p>
                </td>
                <td className="num text-right">{formatEUR(Money.of(o.amountHt))}</td>
                <td className="text-xs">
                  {o.replaced ? (
                    <Badge tone="info">Remplace l&apos;estimation</Badge>
                  ) : o.partial ? (
                    <Badge tone="warning">Exclue sur les semaines estimées</Badge>
                  ) : o.excluded ? (
                    <Badge tone="warning">Exclue du résultat</Badge>
                  ) : o.decision === "keep" ? (
                    <Badge tone="info">S&apos;ajoute à l&apos;estimation</Badge>
                  ) : (
                    <Badge tone="info">Comptée (aucune estimation injectée)</Badge>
                  )}
                  <p className="mt-1 text-muted">{o.reason}</p>
                </td>
                {canDecide && (
                  <td className="whitespace-nowrap">
                    <form action={resultDoubleCountAction} className="flex flex-col gap-1">
                      <FormPending />
                      <input type="hidden" name="id" value={o.expenseId} />
                      {o.decision !== null && (
                        <button name="decision" value="" className={buttonClass("ghost", "sm")}>
                          {o.status === "forecast"
                            ? "Par défaut : l'estimation prime sur la prévision"
                            : "La charge remplace l'estimation"}
                        </button>
                      )}
                      {o.decision !== "keep" && (
                        <button name="decision" value="keep" className={buttonClass("secondary", "sm")}>
                          S&apos;ajoute à l&apos;estimation
                        </button>
                      )}
                      {o.decision !== "exclude" && (
                        <button name="decision" value="exclude" className={buttonClass("ghost", "sm")}>
                          Exclure la charge
                        </button>
                      )}
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}
