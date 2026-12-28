import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { budgetBoard, canSetBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { budgetViews } from "@/components/purchasing/budget-views";
import { BudgetBar } from "@/components/purchasing/budget-bar";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { COST_CENTERS, COST_CENTER_LABELS, type CostCenter } from "@/lib/purchasing/cost-centers";
import { loadScope } from "../../scope-data";
import { saveBudgetsAction } from "../commandes/actions";

export const metadata: Metadata = { title: "Budgets" };

/**
 * Budgets d'achat de la semaine par poste (v0.401) : quatre montants par établissement, rien d'autre.
 * Au-delà, la commande d'une personne qui ne peut pas valider attend un responsable (accueil Achats, un clic).
 */
export default async function BudgetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = canSetBudgets(s.ctx);
  const boards = await Promise.all(scope.establishmentIds.map((e) => budgetBoard(s.ctx, e)));
  const name = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const fr = (v: string | null) => (v ? v.replace(/\.?0+$/, "").replace(".", ",") : "");
  return (
    <>
      <ModuleHeader title="Budgets" />
      <p className="mb-4 text-meta text-muted">HT par semaine. Au-delà : commande à valider.</p>
      <div className="space-y-4">
        {boards.map((b) => {
          const views = budgetViews(b);
          const shown = (c: CostCenter) => fr(views.find((v) => v.costCenter === c)?.budget ?? null);
          return (
            <Card key={b.establishmentId} data-budgets={b.establishmentId}>
              {boards.length > 1 && <h2 className="mb-3 font-semibold">{name.get(b.establishmentId)}</h2>}
              {canEdit ? (
                <ActionForm
                  action={saveBudgetsAction}
                  submit="Enregistrer"
                  hidden={{ establishmentId: b.establishmentId }}
                  lus={Object.fromEntries(COST_CENTERS.map((c) => [c, shown(c)]))}
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    {COST_CENTERS.map((c) => (
                      <div key={c}>
                        <Label htmlFor={`${b.establishmentId}-${c}`}>{COST_CENTER_LABELS[c]}</Label>
                        <Input
                          id={`${b.establishmentId}-${c}`}
                          name={c}
                          inputMode="decimal"
                          placeholder="Aucun"
                          defaultValue={shown(c)}
                          data-budget-input={c}
                        />
                      </div>
                    ))}
                  </div>
                </ActionForm>
              ) : views.some((v) => v.budget) ? null : (
                <p className="text-sm text-muted">Aucun budget choisi pour le moment.</p>
              )}
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {views
                  .filter((v) => v.budget)
                  .map((v) => (
                    <BudgetBar key={v.costCenter} b={v} />
                  ))}
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
