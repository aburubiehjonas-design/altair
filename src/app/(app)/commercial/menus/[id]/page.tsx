import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { listEstablishments } from "@/lib/services/account/structure";
import { SetMenuError, getSetMenu, setMenuCosting } from "@/lib/services/purchasing/set-menus";
import { D, formatEUR } from "@/lib/finance";
import { FOOD_COST_ALERT_PCT } from "@/lib/services/purchasing/recipes";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { deleteSetMenuAction } from "../actions";
import { SetMenuForm } from "../set-menu-form";
import { menuToForm, recipeChoices } from "../menu-data";

export const metadata: Metadata = { title: "Menu prédéfini" };

export default async function EditSetMenuPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("quotes.manage");
  const { id } = await params;
  const m = await getSetMenu(s.ctx, id).catch((e) => {
    if (e instanceof SetMenuError) notFound();
    throw e;
  });
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const today = todayParis();
  const c = await setMenuCosting(s.ctx, m.id, today);
  const range = (a: Parameters<typeof formatEUR>[0] | null, b: Parameters<typeof formatEUR>[0] | null) =>
    a && b ? (a.equals(b) ? formatEUR(a) : `${formatEUR(a)} à ${formatEUR(b)}`) : "Donnée manquante";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title={m.name}
        description="Les devis déjà faits avec ce menu ne changent pas : seules les prochaines propositions reprennent vos modifications."
      />
      {c && (
        <Card className="mb-6" data-formula-costing>
          <CardTitle
            hint={
              c.costing.weighted
                ? `Moyenne pondérée par les ventes de chaque plat du ${c.window.from.split("-").reverse().join("/")} au ${c.window.to.split("-").reverse().join("/")}.`
                : "Aucune vente reliée à ces plats sur 90 jours : moyenne à parts égales."
            }
          >
            Coût et marge de la formule
          </CardTitle>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted">Coût matière / pers.</p>
              <p className="num text-lg font-semibold">{range(c.costing.costMin, c.costing.costMax)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Coût moyen attendu</p>
              <p className="num text-lg font-semibold">
                {c.costing.costAvg ? formatEUR(c.costing.costAvg) : "Donnée manquante"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Marge brute HT / pers.</p>
              <p className="num text-lg font-semibold">
                {c.costing.priceHt.isZero() ? "—" : range(c.costing.marginMin, c.costing.marginMax)}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Coût nourriture (meilleur / pire cas)</p>
              <p className="num text-lg font-semibold">
                {c.costing.foodCostWorstPct && !c.costing.priceHt.isZero() ? (
                  <Badge tone={new D(c.costing.foodCostWorstPct).gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}>
                    {c.costing.foodCostBestPct?.replace(".", ",")} % / {c.costing.foodCostWorstPct.replace(".", ",")} %
                  </Badge>
                ) : (
                  "—"
                )}
              </p>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1 pr-2">Étape</th>
                  <th className="pr-2">Plat</th>
                  <th className="pr-2 text-right">Coût</th>
                  <th className="pr-2 text-right">Supplément TTC</th>
                  <th className="text-right">Part des ventes</th>
                </tr>
              </thead>
              <tbody>
                {c.costing.courses.flatMap((co) =>
                  co.choices.map((x, k) => (
                    <tr key={`${co.label}-${x.recipeId}`} className="border-t border-border">
                      <td className="py-1.5 pr-2 font-medium">{k === 0 ? co.label : ""}</td>
                      <td className="pr-2">
                        {c.names[x.recipeId] ?? "Fiche supprimée"}
                        {c.costing.worstPath.includes(x.recipeId) && co.choices.length > 1 && (
                          <Badge tone="warning" className="ml-2">
                            le moins rentable
                          </Badge>
                        )}
                      </td>
                      <td className="num pr-2 text-right">{x.cost ? formatEUR(x.cost) : "Donnée manquante"}</td>
                      <td className="num pr-2 text-right">
                        {x.supplementTtc.isZero() ? "—" : formatEUR(x.supplementTtc)}
                      </td>
                      <td className="num text-right">
                        {x.share ? `${new D(x.share).times(100).toDecimalPlaces(0).toString()} %` : "—"}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted">
            Estimation de gestion depuis les fiches techniques (dernier prix d&apos;achat connu), jamais un résultat
            comptable. {c.costing.formula}
          </p>
        </Card>
      )}
      <SetMenuForm
        id={m.id}
        initial={menuToForm(m)}
        establishments={ests}
        recipes={await recipeChoices(s.ctx)}
        today={today}
      />
      <Card className="mt-6">
        <ActionForm
          action={deleteSetMenuAction}
          hidden={{ id: m.id }}
          submit="Supprimer ce menu"
          confirm={`Supprimer le menu « ${m.name} » ? Les devis existants ne changent pas.`}
          buttonClass="inline-flex h-11 items-center rounded-btn border border-danger/25 px-3 text-sm font-semibold text-danger hover:bg-danger/8 lg:h-9"
        />
      </Card>
    </>
  );
}
