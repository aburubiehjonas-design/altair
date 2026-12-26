import { OpenedSince } from "@/components/ui/opened-since";
import { Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { saveBudgetAction } from "./actions";
import { monthLabel, pctFr, eur, input } from "./budget-commun";
import type { BudgetPageData } from "./budget-donnees";

/** Budget de chaque mois de l'année. */
export function BudgetYearCard({
  canEdit,
  month,
  single,
  year,
}: {
  canEdit: BudgetPageData["canEdit"];
  month: BudgetPageData["month"];
  single: NonNullable<BudgetPageData["single"]>;
  year: NonNullable<BudgetPageData["year"]>;
}) {
  return (
    <Card className="mt-6" data-budget-year>
      <CardTitle
        hint={
          canEdit
            ? "Montants HT. Laissez une case vide s'il n'y a pas d'objectif ; videz toutes les cases d'un mois pour le retirer."
            : "Lecture seule : seule la direction modifie le budget."
        }
      >
        Objectifs {month.slice(0, 4)} — {single.name}
      </CardTitle>
      <div className="space-y-2">
        {year.map((y) => (
          <details
            key={y.month}
            open={y.month === month}
            className="rounded-xl border border-border bg-surface-2/60 px-4 py-3"
            data-budget-month={y.month}
          >
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium">{monthLabel(y.month)}</span>
              <span className="text-xs text-muted">
                {y.budget
                  ? [
                      y.budget.revenueHt && `CA ${eur(y.budget.revenueHt)}`,
                      y.budget.covers !== null && `${y.budget.covers} couverts`,
                      y.budget.foodCostPct && `nourriture ${pctFr(input(y.budget.foodCostPct))}`,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Objectif partiel"
                  : "Aucun objectif"}
              </span>
            </summary>
            {canEdit ? (
              <ActionForm
                action={saveBudgetAction}
                hidden={{ establishmentId: single.id, month: y.month }}
                submit="Enregistrer"
                className="mt-3 space-y-3"
              >
                <OpenedSince />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div>
                    <Label htmlFor={`rv-${y.month}`}>CA HT (€)</Label>
                    <Input
                      id={`rv-${y.month}`}
                      name="revenueHt"
                      inputMode="decimal"
                      defaultValue={input(y.budget?.revenueHt)}
                      placeholder="ex. 85 000"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`cv-${y.month}`}>Couverts</Label>
                    <Input
                      id={`cv-${y.month}`}
                      name="covers"
                      inputMode="numeric"
                      defaultValue={input(y.budget?.covers)}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`ch-${y.month}`}>Charges HT (€)</Label>
                    <Input
                      id={`ch-${y.month}`}
                      name="chargesHt"
                      inputMode="decimal"
                      defaultValue={input(y.budget?.chargesHt)}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`fc-${y.month}`}>Coût nourriture (%)</Label>
                    <Input
                      id={`fc-${y.month}`}
                      name="foodCostPct"
                      inputMode="decimal"
                      defaultValue={input(y.budget?.foodCostPct)}
                      placeholder="ex. 28"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`bc-${y.month}`}>Coût boissons (%)</Label>
                    <Input
                      id={`bc-${y.month}`}
                      name="beverageCostPct"
                      inputMode="decimal"
                      defaultValue={input(y.budget?.beverageCostPct)}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`lc-${y.month}`}>Coût du personnel (%)</Label>
                    <Input
                      id={`lc-${y.month}`}
                      name="laborCostPct"
                      inputMode="decimal"
                      defaultValue={input(y.budget?.laborCostPct)}
                    />
                  </div>
                </div>
                {y.month.slice(5) !== "12" && (
                  <label className="flex items-center gap-2 text-xs text-muted">
                    <input type="checkbox" name="untilDecember" value="1" className="h-4 w-4" />
                    Appliquer aussi aux mois suivants jusqu&apos;en décembre
                  </label>
                )}
              </ActionForm>
            ) : null}
          </details>
        ))}
      </div>
    </Card>
  );
}
