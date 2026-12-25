import { D, formatEUR, Money } from "@/lib/finance";
import { DAY_LABELS, fmtHours, shortDate } from "@/lib/team/planning";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { Card, CardTitle } from "@/components/ui/primitives";
import { BudgetForm, ValidateDayButton } from "./editors";
import { pluriel } from "@/lib/format/pluriel";
import type { PlanningView } from "./view-data";

export function HoursView({ v }: { v: PlanningView }) {
  const { today, monday, w, canManage, c, perf } = v;
  const eur = (d: D | null) => (d ? formatEUR(Money.of(d.toFixed(2))) : "Donnée manquante");
  const pct = (d: D | null) => (d ? `${d.toString().replace(".", ",")} %` : "Donnée manquante");
  const eph = (d: D | null) => (d ? `${formatEUR(Money.of(d.toFixed(2)))}/h` : "Donnée manquante");
  const reserved = <span className="text-muted">Réservé à la paie</span>;
  const t = perf.totals,
    f = perf.forecast;
  const total = (d: D | null) => (d || perf.laborSeen ? eur(d) : "réservé à la paie");
  const partial =
    perf.salesDaysCount && perf.salesDaysCount < 7
      ? `sur ${perf.salesDaysCount > 1 ? `les ${perf.salesDaysCount} jours` : "le jour"} dont le chiffre d'affaires est connu`
      : "";
  const missingSales = perf.canSales ? "Aucune vente importée" : "Ventes non visibles avec votre rôle";
  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        {[
          {
            label: "Chiffre d'affaires HT",
            prev: f.salesHt ? eur(f.salesHt) : "Non saisi",
            real: t.salesHt ? eur(t.salesHt) : missingSales,
            hint: perf.salesDaysCount ? `${pluriel(perf.salesDaysCount, "jour importé")}` : "",
          },
          {
            label: "Heures",
            prev: f.hoursMinutes !== null ? fmtHours(f.hoursMinutes) : "Non saisi",
            real: `${fmtHours(t.allValidated ? t.realMinutes : t.plannedMinutes)}`,
            hint: t.allValidated
              ? "réelles (tout est validé)"
              : `planifiées · ${t.validatedShifts}/${pluriel(t.shifts, "shift validé")}`,
          },
          {
            label: "Productivité (CA HT / heure)",
            prev: f.productivity ? eph(f.productivity) : "Donnée manquante",
            real: eph(t.productivity),
            hint: t.productivity ? partial : "",
          },
          {
            label: "Coût brut en % du CA",
            prev: !f.costPct && f.salesHt && !perf.laborSeen ? "Réservé à la paie" : pct(f.costPct),
            real: !t.costPct && t.salesHt && !perf.laborSeen ? "Réservé à la paie" : pct(t.costPct),
            hint: `${t.costPct && partial ? `${partial} · ` : ""}coût brut estimé ${total(t.allValidated ? t.realCost : t.plannedCost)} · chargé ${perf.loaded.coefficient ? `${total(t.allValidated ? perf.loaded.real : perf.loaded.planned)} (charges ${perf.loaded.coefficient.replace(/\.?0+$/, "").replace(".", ",")} %, à valider par l'expert-comptable)` : "Donnée manquante : coefficient de charges à saisir dans RH › Masse salariale"}`,
          },
        ].map((k) => (
          <Card key={k.label}>
            <p className="text-meta font-medium text-muted">{k.label}</p>
            <p className="num mt-2 text-h3 font-bold leading-tight tracking-[-0.03em] text-fg">{k.real}</p>
            <p className="num mt-1 text-xs text-muted">Prévu : {k.prev}</p>
            {k.hint && <p className="mt-1 text-xs text-muted">{k.hint}</p>}
          </Card>
        ))}
      </div>
      {canManage && (
        <Card>
          <CardTitle hint="Sert à comparer le prévu au réel ; le CA réel vient des ventes importées">
            Budget de la semaine
          </CardTitle>
          <BudgetForm
            c={c}
            week={monday}
            salesForecastHt={w.budget.salesForecastHt ? w.budget.salesForecastHt.toFixed(2).replace(".", ",") : ""}
            hoursBudget={w.budget.hoursBudget ? w.budget.hoursBudget.toString().replace(".", ",") : ""}
          />
        </Card>
      )}
      <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Jour par jour (défilement horizontal)">
        <CardTitle hint="Coût brut estimé = heures × taux horaire du contrat, hors charges, majorations et primes. Estimation de gestion, pas la paie.">
          Jour par jour
        </CardTitle>
        <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr:hover_td]:bg-surface-2/50">
          <thead>
            <tr>
              <th>Jour</th>
              <th className="!text-right">Planifié</th>
              <th className="!text-right">Réel</th>
              <th>Validation</th>
              <th className="!text-right">CA HT</th>
              <th className="!text-right">Coût brut</th>
              <th className="!text-right">€ / h</th>
              <th className="!text-right">% du CA</th>
            </tr>
          </thead>
          <tbody>
            {perf.days.map((d, i) => {
              const pending = d.shiftCount - d.validatedCount;
              return (
                <tr key={d.date}>
                  <td>
                    {DAY_LABELS[i]} {shortDate(d.date)}
                  </td>
                  <td className="num text-right">{fmtHours(d.plannedMinutes)}</td>
                  <td className="num text-right">{d.realMinutes !== null ? fmtHours(d.realMinutes) : "—"}</td>
                  <td className="text-xs">
                    {!d.shiftCount ? (
                      <span className="text-muted">Aucun shift</span>
                    ) : d.allValidated ? (
                      <span className="text-success">Tout validé</span>
                    ) : d.date > today ? (
                      <span className="text-muted">À venir</span>
                    ) : canManage ? (
                      <ValidateDayButton c={c} date={d.date} pending={pending} />
                    ) : (
                      <span className="text-warning">{pending} à valider</span>
                    )}
                  </td>
                  <td className="num text-right">
                    {d.salesHt ? (
                      eur(d.salesHt)
                    ) : (
                      <span
                        data-manque="Les ventes de ce jour ne sont pas arrivées, ou votre rôle ne les montre pas."
                        className="text-muted"
                      >
                        Donnée manquante
                      </span>
                    )}
                  </td>
                  <td className="num text-right">
                    {!perf.laborSeen ? reserved : eur(d.allValidated ? d.realCost : d.plannedCost)}
                  </td>
                  <td className="num text-right">{d.productivity ? eph(d.productivity) : "—"}</td>
                  <td className="num text-right">{d.costPct ? pct(d.costPct) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <MotsDuTableau
          mots={{
            Planifié: "Les heures prévues au planning.",
            Réel: "Les heures vraiment faites, une fois les shifts validés.",
            "Coût brut": "Les heures multipliées par le salaire horaire, sans les cotisations ni les primes.",
            "€ / h": "Les ventes hors taxes pour une heure travaillée. À comparer d'un jour à l'autre.",
            "% du CA": "Sur 100 € vendus hors taxes, combien paient le salaire brut de l'équipe.",
          }}
        />
      </Card>
      <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Par salarié (défilement horizontal)">
        <CardTitle>Par salarié</CardTitle>
        <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr:hover_td]:bg-surface-2/50">
          <thead>
            <tr>
              <th>Salarié</th>
              <th className="!text-right">Contrat</th>
              <th className="!text-right">Planifié</th>
              <th className="!text-right">Réel validé</th>
              <th className="!text-right">Shifts validés</th>
              <th className="!text-right">Repas</th>
              <th className="!text-right">Coût brut estimé</th>
            </tr>
          </thead>
          <tbody>
            {w.rows.map((r) => (
              <tr key={r.employee.id}>
                <td>
                  {r.employee.firstName} {r.employee.lastName}
                  <span className="ml-1 text-xs text-muted">{r.employee.team}</span>
                </td>
                <td className="num text-right">{r.contractMinutes !== null ? fmtHours(r.contractMinutes) : "—"}</td>
                <td className="num text-right">{fmtHours(r.minutes)}</td>
                <td className="num text-right">{r.validated ? fmtHours(r.realMinutes) : "—"}</td>
                <td className="num text-right">
                  {r.validated}/{r.shifts.length}
                </td>
                <td className="num text-right">{r.meals || "—"}</td>
                <td className="num text-right">{!w.paySeen ? reserved : r.cost ? eur(r.cost) : "Donnée manquante"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
