import type { Metadata } from "next";
import Link from "next/link";
import { allergenLabel } from "@/lib/recipes/allergens";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { COURSES, FOOD_COST_ALERT_PCT, listRecipes } from "@/lib/services/stock";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Fiches techniques" };
const courseLabel = (c: string) => COURSES.find((x) => x.code === c)?.label ?? c;
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",")} %`;

export default async function MenusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const archived = sp.archives === "1";
  const recipes = (await listRecipes(s.ctx, { includeArchived: archived })).filter((r) => archived ? r.recipe.archivedAt : true);
  const canManage = hasPermission(s.ctx.role, "recipes.manage");
  return (
    <>
      <PageHeader eyebrow="ALTAIR Menus" title="Fiches techniques"
        description="Coût matière de chaque plat, calculé au dernier prix d'achat connu de chaque ingrédient. Le food cost est rapporté au prix de vente HT."
        actions={canManage && <Link href="/menus/nouvelle" className={buttonClass()}>Nouvelle fiche</Link>} />
      <Card>
        <div className="mb-3 flex gap-3 text-sm">
          <Link href="/menus" className={archived ? "text-muted hover:text-fg" : "font-medium"}>Actives</Link>
          <Link href="/menus?archives=1" className={archived ? "font-medium" : "text-muted hover:text-fg"}>Archivées</Link>
        </div>
        {!recipes.length ? (
          <EmptyState title={archived ? "Aucune fiche archivée" : "Aucune fiche technique"}
            action={!archived && canManage ? <Link href="/menus/nouvelle" className={buttonClass("secondary", "sm")}>Créer une fiche</Link> : undefined}>
            {!archived && "Composez un plat à partir de vos produits et de vos préparations de base : ALTAIR calcule son coût par portion, son food cost, ses allergènes et un prix conseillé."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Fiche</th><th>Type</th><th className="text-right">Coût / portion</th><th className="text-right">Prix TTC</th><th className="text-right">Food cost</th><th className="text-right">Coefficient</th><th className="text-right">Marge HT / portion</th><th>Allergènes</th></tr></thead>
              <tbody>
                {recipes.map(({ recipe: r, cost, allergens }) => (
                  <tr key={r.id}>
                    <td><Link href={`/menus/${r.id}`} className="font-medium hover:underline">{r.name}</Link>{cost.missingPrices > 0 && <Badge tone="warning" className="ml-2">{cost.missingPrices} prix manquant{cost.missingPrices > 1 ? "s" : ""}</Badge>}</td>
                    <td className="text-muted">{courseLabel(r.course)}</td>
                    <td className="num text-right">{cost.costPerPortion ? formatEUR(cost.costPerPortion) : <span className="text-muted">Donnée manquante</span>}</td>
                    <td className="num text-right">{r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : <span className="text-muted">Non renseigné</span>}</td>
                    <td className="num text-right">{cost.foodCostPct ? <Badge tone={cost.foodCostPct.gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}>{pct(cost.foodCostPct)}</Badge> : "—"}</td>
                    <td className="num text-right">{cost.coefficient ? cost.coefficient.toString().replace(".", ",") : "—"}</td>
                    <td className="num text-right">{cost.marginPerPortionHt ? formatEUR(cost.marginPerPortionHt) : "—"}</td>
                    <td className="max-w-56 text-xs text-muted">{allergens.contains.length ? allergens.contains.map(allergenLabel).join(", ") : "—"}{allergens.traces.length > 0 && <span className="block text-[11px] text-muted/70">traces : {allergens.traces.map(allergenLabel).join(", ")}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[11px] text-muted">Source : dernières factures d&apos;achat validées · statut : estimation de gestion · seuil d&apos;alerte food cost : {pct(FOOD_COST_ALERT_PCT)} du prix HT.</p>
          </div>
        )}
      </Card>
    </>
  );
}
