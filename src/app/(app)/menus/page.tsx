import type { Metadata } from "next";
import Link from "next/link";
import { allergenLabel } from "@/lib/recipes/allergens";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { COURSES, FOOD_COST_ALERT_PCT, listRecipes } from "@/lib/services/stock";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { productImage } from "@/lib/purchasing/product-images";
import { recipePhotos } from "@/lib/services/media";

export const metadata: Metadata = { title: "Fiches techniques" };
const courseLabel = (c: string) => COURSES.find((x) => x.code === c)?.label ?? c;
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",")} %`;

export default async function MenusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const archived = sp.archives === "1";
  const recipes = (await listRecipes(s.ctx, { includeArchived: archived })).filter((r) => archived ? r.recipe.archivedAt : true);
  const canManage = hasPermission(s.ctx, "recipes.manage");
  const type = sp.type === "preparations" || sp.type === "recettes" ? sp.type : "";
  const isPrep = (c: string) => c === "preparation";
  const cards = recipes.filter(({ recipe: r }) => type === "" || (type === "preparations") === isPrep(r.course));
  const photos = await recipePhotos(s.ctx, cards.map((c) => c.recipe.id));
  const typeHref = (k: string) => { const p = new URLSearchParams(); if (k) p.set("type", k); if (archived) p.set("archives", "1"); return `/menus${p.size ? `?${p}` : ""}`; };
  return (
    <>
      <div className="hidden lg:block">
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
                    <td className="max-w-56 text-xs text-muted">{allergens.contains.length ? allergens.contains.map(allergenLabel).join(", ") : "—"}{allergens.traces.length > 0 && <span className="block text-xs text-muted">traces : {allergens.traces.map(allergenLabel).join(", ")}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted">Source : dernières factures d&apos;achat validées · statut : estimation de gestion · seuil d&apos;alerte food cost : {pct(FOOD_COST_ALERT_PCT)} du prix HT.</p>
          </div>
        )}
      </Card>
      </div>
      {/* Téléphone et tablette : cartes (après le tableau dans la page, pour que le texte visible sur ordinateur vienne en premier). */}
      <div className="lg:hidden" data-recipe-cards>
        <ModuleHeader title="Recettes" addHref={canManage ? "/menus/nouvelle" : undefined} addLabel="Nouvelle fiche" />
        <StatusTabs label="Type de fiche" active={type} items={[
          { key: "", label: "Tout", count: recipes.length, href: typeHref("") },
          { key: "preparations", label: "Préparations", count: recipes.filter((x) => isPrep(x.recipe.course)).length, href: typeHref("preparations") },
          { key: "recettes", label: "Recettes", count: recipes.filter((x) => !isPrep(x.recipe.course)).length, href: typeHref("recettes") },
        ]} />
        {!cards.length ? <EmptyState title="Aucune fiche technique" action={canManage ? <Link href="/menus/nouvelle" className={buttonClass("secondary", "sm")}>Créer une fiche</Link> : undefined} /> : (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {cards.map(({ recipe: r, cost, lines }) => {
              const photo = photos.get(r.id);
              const priced = lines.length ? Math.round(((lines.length - Math.min(cost.missingPrices, lines.length)) / lines.length) * 100) : 0;
              return (
                <li key={r.id}>
                  <Link href={`/menus/${r.id}`} className="flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-xs touch-manipulation" data-recipe-card={r.name}>
                    <span className="relative block aspect-square bg-surface-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {photo ? <img src={`/media/${photo}`} alt="" className="h-full w-full object-cover" loading="lazy" /> : <img src={productImage(r.name, null, "food")} alt="" className={productImage(r.name, null, "food").startsWith("/produits/photo/") ? "h-full w-full object-cover" : "h-full w-full object-contain p-[22%]"} loading="lazy" />}
                      <span className={`absolute left-3 top-3 rounded-lg px-2 py-1 text-[12px] font-bold ${cost.missingPrices ? "bg-warning/15 text-warning" : "bg-success/15 text-success"}`}>{cost.missingPrices ? `${cost.missingPrices} prix manquant${cost.missingPrices > 1 ? "s" : ""}` : "Entièrement chiffrée"}</span>
                    </span>
                    <span className="flex flex-1 flex-col p-4">
                      <span className="text-[12px] font-semibold uppercase tracking-wider text-muted">{courseLabel(r.course)}</span>
                      <span className="mt-1 text-[17px] font-bold leading-snug">{r.name}</span>
                      <span className="mt-1 text-[13px] text-muted">{lines.length} ingrédient{lines.length > 1 ? "s" : ""} · {priced} % chiffrés</span>
                      <span className="mt-auto block border-t border-border pt-3">
                        <span className="block text-[13px] text-muted">Coût par portion</span>
                        <span className="num text-xl font-bold">{cost.costPerPortion ? formatEUR(cost.costPerPortion) : "Donnée manquante"}</span>{cost.costPerPortion && <span className="text-[13px] text-muted"> HT</span>}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
