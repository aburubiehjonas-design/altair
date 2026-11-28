import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { COURSES, FOOD_COST_ALERT_PCT, getRecipe, recipeItemOptions } from "@/lib/services/stock";
import { D, FR_VAT_RATES, Money, formatEUR, formatQuantity, formatUnitPrice, formatVatRate } from "@/lib/finance";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { RecipeForm } from "../recipe-form";
import { archiveRecipeAction } from "../../stocks/actions";

export const metadata: Metadata = { title: "Fiche technique" };
const day = (d: string) => d.split("-").reverse().join("/");
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",")} %`;

export default async function RecipePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("recipes.view");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getRecipe(s.ctx, id);
  if (!data) notFound();
  const { recipe: r, lines, cost } = data;
  const canManage = hasPermission(s.ctx.role, "recipes.manage");
  const items = canManage ? await recipeItemOptions(s.ctx) : [];
  const decimal = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v).replace(".", ",");
  const vatRate = FR_VAT_RATES.find((x) => new D(x.rate).eq(r.vatRate))?.rate ?? r.vatRate;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Menus" title={r.name}
        description={`${COURSES.find((c) => c.code === r.course)?.label ?? r.course} · ${decimal(r.portions)} portion${decimal(r.portions) === "1" ? "" : "s"}${r.archivedAt ? " · archivée" : ""}`}
        actions={<Link href="/menus" className="text-sm text-muted hover:text-fg">← Toutes les fiches</Link>} />
      {sp.cree === "1" && <div className="mb-4"><Alert tone="success" title="Fiche technique créée." /></div>}
      <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardTitle hint="Au dernier prix d'achat connu">Coût de revient</CardTitle>
          <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm">
            <dt className="text-muted">Coût matière total</dt><dd className="num text-right">{cost.totalCost ? formatEUR(cost.totalCost) : "Donnée manquante"}</dd>
            <dt className="font-medium">Coût par portion</dt><dd className="num text-right font-medium">{cost.costPerPortion ? formatEUR(cost.costPerPortion) : "Donnée manquante"}</dd>
            <dt className="text-muted">Prix de vente TTC (TVA {formatVatRate(r.vatRate)})</dt><dd className="num text-right">{r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : "Non renseigné"}</dd>
            <dt className="text-muted">Prix de vente HT</dt><dd className="num text-right">{cost.sellingPriceHt ? formatEUR(cost.sellingPriceHt) : "—"}</dd>
            <dt className="font-medium">Food cost</dt><dd className="num text-right">{cost.foodCostPct ? <Badge tone={cost.foodCostPct.gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}>{pct(cost.foodCostPct)}</Badge> : "—"}</dd>
            <dt className="text-muted">Coefficient multiplicateur</dt><dd className="num text-right">{cost.coefficient ? cost.coefficient.toString().replace(".", ",") : "—"}</dd>
            <dt className="text-muted">Marge HT par portion</dt><dd className="num text-right">{cost.marginPerPortionHt ? formatEUR(cost.marginPerPortionHt) : "—"}</dd>
          </dl>
          {cost.missingPrices > 0 && <div className="mt-4"><Alert tone="warning" title={`${cost.missingPrices} ingrédient${cost.missingPrices > 1 ? "s" : ""} sans prix d'achat`}>Saisissez une facture contenant cet article pour obtenir le coût complet.</Alert></div>}
          {cost.foodCostPct?.gte(FOOD_COST_ALERT_PCT) && <div className="mt-4"><Alert tone="warning" title="Food cost élevé">Au-delà de {pct(FOOD_COST_ALERT_PCT)}, revoyez le grammage, le fournisseur ou le prix de vente.</Alert></div>}
          <p className="mt-4 text-[11px] text-muted">Statut : estimation de gestion, non validée par la comptabilité.</p>
        </Card>
        <Card>
          <CardTitle>Ingrédients</CardTitle>
          {!lines.length ? <p className="text-sm text-muted">Aucun ingrédient.</p> : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead><tr><th>Article</th><th className="text-right">Quantité</th><th className="text-right">Dernier prix HT</th><th className="text-right">Coût</th></tr></thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={l.line.id}>
                      <td>{l.name}</td>
                      <td className="num text-right">{formatQuantity(l.line.quantity)} {l.line.unit}</td>
                      <td className="num text-right">{l.price ? <span title={l.price.source === "catalogue" ? "Prix catalogue (aucune facture)" : `${l.price.supplier}, facture du ${day(l.price.date)}`}>{formatUnitPrice(l.price.price)} / {l.itemUnit}{l.price.source === "catalogue" && <span className="ml-1 text-[10px] text-muted">cat.</span>}</span> : <span className="text-warning">Donnée manquante</span>}</td>
                      <td className="num text-right">{cost.lineCosts[i] ? formatEUR(cost.lineCosts[i]!.round()) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.method && <><h3 className="mt-5 mb-1 text-sm font-semibold">Méthode</h3><p className="whitespace-pre-line text-sm text-muted">{r.method}</p></>}
        </Card>
      </div>
      {canManage && (
        <Card className="mt-6">
          <CardTitle action={
            <form action={archiveRecipeAction}>
              <input type="hidden" name="id" value={r.id} /><input type="hidden" name="archived" value={r.archivedAt ? "0" : "1"} />
              <Button type="submit" variant="secondary" size="sm">{r.archivedAt ? "Restaurer la fiche" : "Archiver la fiche"}</Button>
            </form>
          }>Modifier la fiche</CardTitle>
          <RecipeForm items={items} initial={{ id: r.id, name: r.name, course: r.course, portions: decimal(r.portions), sellingPriceTtc: r.sellingPriceTtc ? decimal(r.sellingPriceTtc) : "", vatRate, method: r.method ?? "", lines: lines.map((l) => ({ itemId: l.line.itemId, quantity: decimal(l.line.quantity), unit: l.line.unit })) }} />
        </Card>
      )}
    </>
  );
}
