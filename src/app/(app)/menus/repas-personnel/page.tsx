import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import { listStaffMeals, mealPeople, staffMealRecap } from "@/lib/services/haccp/staff-meals";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { mealValueFor } from "@/lib/team/meal-value";
import { repasDuMoment } from "@/lib/haccp/service-time";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { MealForm } from "./meal-form";
import { Recapitulatif, RepasSaisis } from "./parties";

export const metadata: Metadata = { title: "Repas du personnel" };

export default async function StaffMealsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("recipes.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "stock.manage"),
    canSee = hasPermission(s.ctx, "team.view");
  const today = todayParis();
  const repas = repasDuMoment(new Date());
  const month =
    typeof sp.mois === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : repas.day.slice(0, 7);
  const fiche = typeof sp.fiche === "string" ? sp.fiche : "";
  const [recipes, people, recap, rows, params] = est
    ? await Promise.all([
        canRecord ? listRecipes(s.ctx) : Promise.resolve([]),
        canRecord ? mealPeople(s.ctx, est.id, repas.day) : Promise.resolve([]),
        canSee ? staffMealRecap(s.ctx, est.id, month) : Promise.resolve(null),
        canSee ? listStaffMeals(s.ctx, est.id, month) : Promise.resolve([]),
        hasPermission(s.ctx, "finance.view") ? getPayrollParameters(s.ctx, est.id) : Promise.resolve(null),
      ])
    : [[], [], null, [], null];
  // C01-166 : même règle que l'enregistrement (au moins 1 minimum garanti). L'écran annonçait « non renseignée » ou un
  // montant plus bas que celui retenu.
  const mealValue = mealValueFor(
    today,
    params?.find((p) => p.effectiveFrom <= today && p.mealValue !== null)?.mealValue ?? null,
  );
  const qs = (m: string) => `/menus/repas-personnel?${new URLSearchParams({ ...(est ? { e: est.id } : {}), mois: m })}`;
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Repas du personnel"
        description="Les repas pris par l'équipe, notés depuis la fiche du plat : offerts, au prix de revient ou à prix libre. ALTAIR calcule leur coût, le total du mois et l'avantage en nature estimé pour la paie."
        actions={
          est && (
            <EstablishmentPicker
              action="/menus/repas-personnel"
              establishments={scope.establishments}
              selected={est.id}
            />
          )
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          {canRecord && (
            <Card className="min-w-0 xl:self-start">
              <CardTitle>Nouveau repas</CardTitle>
              <MealForm
                key={est.id}
                establishmentId={est.id}
                today={today}
                day={repas.day}
                defaultService={repas.service}
                mealValue={params === null ? "selon vos paramètres" : mealValue ? formatEUR(Money.of(mealValue)) : null}
                initialRecipeId={recipes.some((r) => r.recipe.id === fiche) ? fiche : ""}
                recipes={recipes
                  .filter((r) => r.recipe.course !== "preparation")
                  .map((r) => ({
                    id: r.recipe.id,
                    name: r.recipe.name,
                    course: r.recipe.course,
                    costPerPortion: r.cost.costPerPortion ? formatEUR(r.cost.costPerPortion) : null,
                  }))}
                people={people}
              />
            </Card>
          )}
          {canSee && recap ? (
            <div className="min-w-0 space-y-6">
              <Recapitulatif recap={recap} month={month} today={today} qs={qs} />
              {/* Mois sans repas : le récapitulatif le dit déjà (C03-343). */}
              {rows.length > 0 && <RepasSaisis rows={rows} canRecord={canRecord} />}
            </div>
          ) : !canRecord ? (
            <EmptyState title="Accès réservé">
              Le récapitulatif est réservé aux personnes qui ont accès à l&apos;équipe.
            </EmptyState>
          ) : null}
        </div>
      )}
    </>
  );
}
