import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { D } from "@/lib/finance";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";
import { productionPlan } from "@/lib/services/purchasing/recipes-lecture";
import { pluriel } from "@/lib/format/pluriel";
import { planFrom, planQuery } from "@/lib/recipes/last-plan";
import { KeepAwake } from "@/components/pwa/keep-awake";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { SheetCheck, SheetReset } from "../[id]/fabrication/sheet-check";
import { PlanForm } from "./plan-form";

export const metadata: Metadata = { title: "Mise en place" };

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
  const { dishes, unpriced, result } = await productionPlan(s.ctx, plan);
  const planned = new Map(plan.map((p) => [p.recipeId, p.servings]));
  const asked = plan.length > 0;
  // Cases gardées par liste : d'autres couverts font d'autres quantités, donc une autre liste.
  const sheet = `mise-en-place|${planQuery(plan)}`;
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Mise en place"
        description="Saisissez les couverts prévus par plat : ALTAIR calcule les préparations à faire et les produits à sortir, depuis vos fiches techniques. Imprimez la liste et cochez au fur et à mesure."
        actions={
          asked ? (
            <PrintButton label="Imprimer la liste" pdf={`/menus/mise-en-place/pdf?${planQuery(plan)}`} />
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
            <PlanForm
              asked={asked}
              dishes={dishes
                .map((d) => ({ id: d.id, name: d.name, servings: planned.get(d.id) ?? null }))
                // Les plats prévus d'abord : on relit sa saisie sans parcourir toute la carte.
                .sort((a, b) => Number(b.servings !== null) - Number(a.servings !== null))}
            />
            {unpriced.length > 0 && (
              <details className="mt-4 text-sm text-muted" data-unpriced-dishes>
                <summary className="cursor-pointer py-2 font-medium text-accent">
                  {pluriel(unpriced.length, "plat")} sans prix de vente, absent{unpriced.length > 1 ? "s" : ""} de cette
                  liste
                </summary>
                <ul className="divide-y divide-border">
                  {unpriced.map((d) => (
                    <li key={d.id}>
                      <Link href={`/menus/${d.id}`} className="flex min-h-11 items-center text-accent underline">
                        {d.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
          <div id="a-preparer" className="scroll-mt-24 space-y-6" data-mise-en-place-result>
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
                <KeepAwake />
                <Card>
                  <CardTitle>Préparations à faire</CardTitle>
                  {result.preparations.length ? (
                    <ul className="mt-2 divide-y divide-border">
                      {result.preparations.map((p) => (
                        <li key={`${p.recipeId}${p.unit}`}>
                          <label className="flex min-h-11 items-center gap-3 text-sm">
                            <SheetCheck sheet={sheet} mark={`${p.recipeId}${p.unit}`} />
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
                            <SheetCheck sheet={sheet} mark={`${p.itemId}${p.unit}`} />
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
                <SheetReset sheet={sheet} />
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
