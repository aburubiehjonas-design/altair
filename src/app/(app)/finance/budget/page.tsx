import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { Alert, Card, CardTitle, Input, PageHeader, Select } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { eur, pctFr, MONTHS } from "./budget-commun";
import { budgetPageData } from "./budget-donnees";
import { BudgetVsActualCard } from "./budget-mois";
import { BudgetHistoryCard } from "./budget-historique";
import { BudgetYearCard } from "./budget-annee";

export const metadata: Metadata = { title: "Budget mensuel" };

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const { b, canEdit, goal, hb, hg, month, preview, previewError, q, scope, single, year } = await budgetPageData(
    s,
    searchParams,
  );

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Budget mensuel"
        description="Vos objectifs du mois face au réalisé estimé d'ALTAIR (ventes importées, achats et charges saisis). Un objectif n'est pas un résultat ; la comptabilité officielle reste Pennylane."
        actions={
          <form
            method="get"
            action="/finance/budget"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir le mois et l'établissement"
          >
            <div>
              <label htmlFor="b-e" className="mb-1 block text-xs text-muted">
                Établissement
              </label>
              <Select id="b-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="b-m" className="mb-1 block text-xs text-muted">
                Mois
              </label>
              <Input id="b-m" name="m" type="month" defaultValue={month} className="h-9 text-meta" />
            </div>
            <SubmitOnChange />
            <button
              data-soc-fallback
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Afficher
            </button>
          </form>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      <BudgetVsActualCard b={b} canEdit={canEdit} month={month} q={q} scope={scope} />

      {single && (
        <BudgetHistoryCard
          canEdit={canEdit}
          hb={hb}
          hg={hg}
          month={month}
          preview={preview}
          previewError={previewError}
          single={single}
        />
      )}

      {goal.any && (
        <Card className="mt-6" data-budget-goal-year={goal.year}>
          <CardTitle hint="Le total de vos objectifs du mois. Le mois en cours compte seulement les jours terminés. Le réalisé est l'estimation d'ALTAIR.">
            Objectif de chiffre d&apos;affaires {goal.year}
          </CardTitle>
          <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
            {(
              [
                ["Objectif de l'année", goal.target && eur(goal.target)],
                ["Objectif à hier", goal.targetToDate && eur(goal.targetToDate)],
                ["Réalisé estimé", goal.actual?.value ? eur(goal.actual.value) : null],
                ["Objectif atteint", goal.attainment && pctFr(goal.attainment)],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted">{label}</dt>
                <dd className="num mt-0.5 text-lg font-semibold">
                  {value ?? <span className="text-sm font-normal text-muted">Donnée manquante</span>}
                </dd>
              </div>
            ))}
          </dl>
          {goal.unknownMonths.length > 0 && (
            <p className="mt-3 text-sm text-warning" data-goal-unknown>
              Aucune vente connue en{" "}
              {goal.unknownMonths.map((m) => MONTHS[Number(m.slice(5, 7)) - 1]!.toLowerCase()).join(", ")} : le réalisé
              est incomplet, le pourcentage atteint n&apos;est pas calculé.
            </p>
          )}
          {goal.missingMonths.length > 0 && (
            <p className="mt-3 text-sm text-muted" data-goal-missing>
              Objectif à compléter :{" "}
              {goal.missingMonths.map((m) => MONTHS[Number(m.slice(5, 7)) - 1]!.toLowerCase()).join(", ")}.
            </p>
          )}
        </Card>
      )}

      {single && year ? (
        <BudgetYearCard canEdit={canEdit} month={month} single={single} year={year} />
      ) : (
        <Card className="mt-6">
          <CardTitle>Objectifs par établissement</CardTitle>
          <ul className="flex flex-wrap gap-2 text-sm">
            {scope.establishments.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/finance/budget?m=${month}&e=${e.id}`}
                  className="inline-flex h-10 items-center rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4"
                >
                  {e.name}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
