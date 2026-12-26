import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { D } from "@/lib/finance";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";
import { productionPlan } from "@/lib/services/purchasing/recipes";
import { planFrom } from "@/lib/services/purchasing/recipe-prints";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";

export const metadata: Metadata = { title: "Mise en place" };

const field = "h-11 w-20 rounded-btn border border-border bg-surface px-2 text-right text-sm";

/**
 * Mise en place (audit 60 métiers A-45, v0.562) : le chef saisit les couverts prévus par plat, ALTAIR calcule les
 * préparations de base et les produits à sortir depuis les fiches techniques. Liste imprimable et cochable.
 */
export default async function ProductionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const plan = planFrom(Object.entries(sp));
  const { dishes, result } = await productionPlan(s.ctx, plan);
  const planned = new Map(plan.map((p) => [p.recipeId, p.servings]));
  const asked = plan.length > 0;
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Mise en place"
        description="Saisissez les couverts prévus par plat : ALTAIR calcule les préparations à faire et les produits à sortir, depuis vos fiches techniques. Imprimez la liste et cochez au fur et à mesure."
        actions={
          asked ? (
            <PrintButton
              label="Imprimer la liste"
              pdf={`/menus/mise-en-place/pdf?${new URLSearchParams(plan.map((p) => [`q_${p.recipeId}`, String(p.servings)]))}`}
            />
          ) : undefined
        }
      />
      {!dishes.length ? (
        <EmptyState title="Aucun plat vendu">
          Ajoutez un prix de vente à vos fiches techniques (hors préparations de base) pour préparer une mise en place.
        </EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <Card className="print:hidden">
            <CardTitle>Couverts prévus</CardTitle>
            <form method="get" className="mt-3 space-y-2" data-mise-en-place-form>
              <ul className="max-h-[60vh] space-y-1 overflow-y-auto pr-1">
                {dishes.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3">
                    <label htmlFor={`q_${d.id}`} className="min-w-0 flex-1 truncate text-sm">
                      {d.name}
                    </label>
                    <input
                      id={`q_${d.id}`}
                      name={`q_${d.id}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={5000}
                      step={1}
                      defaultValue={planned.get(d.id) ?? ""}
                      className={field}
                    />
                  </li>
                ))}
              </ul>
              <button
                type="submit"
                className="inline-flex h-11 w-full items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
              >
                Calculer la mise en place
              </button>
            </form>
          </Card>
          <div className="space-y-6" data-mise-en-place-result>
            {!asked ? (
              <p className="text-sm text-muted">Indiquez au moins un plat et son nombre de couverts.</p>
            ) : (
              <>
                {result.unknownYield.length > 0 && (
                  <Alert tone="warning" title="Rendement à compléter">
                    Indiquez le rendement de ces préparations dans leur fiche (au poids ou au volume, comme dans les
                    plats) pour compter leurs produits : {result.unknownYield.join(", ")}.
                  </Alert>
                )}
                <Card>
                  <CardTitle>Préparations à faire</CardTitle>
                  {result.preparations.length ? (
                    <ul className="mt-2 divide-y divide-border">
                      {result.preparations.map((p) => (
                        <li key={`${p.recipeId}${p.unit}`}>
                          <label className="flex min-h-11 items-center gap-3 text-sm">
                            <input type="checkbox" className="h-5 w-5" />
                            <span className="flex-1">{p.name}</span>
                            <span className="font-semibold tabular-nums">{kitchenQty(new D(p.quantity), p.unit)}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-muted">Aucune préparation de base dans ces plats.</p>
                  )}
                </Card>
                <Card>
                  <CardTitle>Produits à sortir</CardTitle>
                  {result.products.length ? (
                    <ul className="mt-2 divide-y divide-border">
                      {result.products.map((p) => (
                        <li key={`${p.itemId}${p.unit}`}>
                          <label className="flex min-h-11 items-center gap-3 text-sm">
                            <input type="checkbox" className="h-5 w-5" />
                            <span className="flex-1">{p.name}</span>
                            <span className="font-semibold tabular-nums">{kitchenQty(new D(p.quantity), p.unit)}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-muted">Aucun produit dans ces fiches.</p>
                  )}
                </Card>
                <p className="text-xs text-muted">
                  Quantités brutes (pertes de préparation comprises), calculées depuis les fiches techniques : à ajuster
                  selon le service.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
