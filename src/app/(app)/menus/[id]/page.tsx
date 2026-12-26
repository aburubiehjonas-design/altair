import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChefHat, Copy, Pencil, UtensilsCrossed } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import {
  COURSES,
  DEFAULT_TARGET_MARGIN_PCT,
  FOOD_COST_ALERT_PCT,
  getRecipe,
  recipeVersionHistory,
} from "@/lib/services/purchasing/recipes";
import {
  D,
  Money,
  PORTION_UNIT,
  grossQuantity,
  formatEUR,
  formatQuantity,
  formatUnitPrice,
  formatVatRate,
  suggestedPrice,
} from "@/lib/finance";
import { allergenLabel } from "@/lib/recipes/allergens";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { RecipeForm } from "../recipe-form";
import { frDecimal, recipeFormOptions, recipeInitial } from "../recipe-data";
import { AskForm } from "@/components/ui/ask-form";
import { archiveWarning } from "@/lib/recipes/archive-warning";
import { archiveRecipeAction, duplicateRecipeAction } from "../../stocks/actions";
import { recipePhotos } from "@/lib/services/marketing/media";
import { RecipePhoto } from "../recipe-photo";
import { listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { effectiveRecipeCategory } from "@/lib/recipes/categories";
import { pluriel } from "@/lib/format/pluriel";
import { recipeNutritionFor, searchCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import { NutritionCard } from "./nutrition-card";

export const metadata: Metadata = { title: "Fiche technique" };
const day = (d: string) => d.split("-").reverse().join("/");
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",").replace(/^-/, "−")} %`;
const unitLabel = (u: string, q: string) => (u === PORTION_UNIT ? (new D(q).gt(1) ? "portions" : "portion") : u);

/** Premier mot utile d'un nom de produit (« Beurre doux 250g » → « beurre ») pour proposer des aliments Ciqual. */
function firstFoodWord(name: string) {
  const w = name
    .toLowerCase()
    .split(/[^a-zà-ÿœ]+/)
    .find((x) => x.length >= 3 && !["les", "des", "pour", "avec"].includes(x));
  return w ?? name;
}

export default async function RecipePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getRecipe(s.ctx, id);
  if (!data) notFound();
  const { recipe: r, lines, cost, shares, allergens, usedBy } = data;
  const canManage = hasPermission(s.ctx, "recipes.manage");
  const canArchive = canManage && (await coversAllEstablishments(s.ctx));
  const archiveQuestion = r.archivedAt
    ? null
    : archiveWarning(
        r.name,
        usedBy.filter((u) => !u.archived).map((u) => u.name),
        true,
      );
  // v0.764 : valeurs nutritionnelles (Ciqual) ; choix de l'aliment d'un ingrédient par ?ciqual=<produit>&q=<texte>.
  const canChooseFood = hasPermission(s.ctx, "stock.manage");
  const choosing = canChooseFood && typeof sp.ciqual === "string" ? sp.ciqual : null;
  const foodQuery = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const [opts, versions, photos, categories, nutrition, foodResults] = await Promise.all([
    canManage ? recipeFormOptions(s.ctx, lines) : null,
    recipeVersionHistory(s.ctx, r.id),
    recipePhotos(s.ctx, [r.id]),
    listRecipeCategories(s.ctx),
    recipeNutritionFor(s.ctx, r.id).catch(() => null), // carte d'appoint : jamais bloquante
    choosing && foodQuery ? searchCiqual(s.ctx, foodQuery) : Promise.resolve([]),
  ]);
  // « Changer » sans texte : propositions d'après le nom du produit, tout de suite.
  const choosingName = choosing ? nutrition?.ingredients.find((i) => i.itemId === choosing)?.name : undefined;
  const foodChoices =
    choosing && !foodQuery && choosingName ? await searchCiqual(s.ctx, firstFoodWord(choosingName)) : foodResults;
  const category = effectiveRecipeCategory(r, categories).category;
  const photoId = photos.get(r.id) ?? null;
  const margin = r.targetMarginPct ?? DEFAULT_TARGET_MARGIN_PCT;
  const suggestion = cost.costPerPortion ? suggestedPrice(cost.costPerPortion, margin, r.vatRate) : null;
  const grossMargin = cost.foodCostPct ? new D(100).minus(cost.foodCostPct) : null;
  // A-07 (audit Achats 14/12) : la fiche se lit d'abord ; la modification a sa propre page (?modifier=1).
  if (canManage && opts && (sp.modifier === "1" || sp.copie === "1"))
    return (
      <>
        <ModuleHeader title={`Modifier : ${r.name}`} back={`/menus/${r.id}`} />
        {sp.copie === "1" && (
          <div className="mb-4">
            <Alert tone="success" title="Copie créée.">
              Renommez-la et ajustez-la ci-dessous.
            </Alert>
          </div>
        )}
        <div className="space-y-6">
          <Card>
            <CardTitle hint="Rangée aussi dans la médiathèque">Photo du plat</CardTitle>
            <RecipePhoto
              recipeId={r.id}
              name={r.name}
              photoUrl={photoId ? `/media/${photoId}` : null}
              canManage={canManage}
            />
          </Card>
          <Card>
            <CardTitle
              action={
                !canArchive && !r.archivedAt ? undefined : archiveQuestion ? (
                  <AskForm action={archiveRecipeAction} message={archiveQuestion} confirmLabel="Oui, archiver">
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="archived" value="1" />
                    <Button type="submit" variant="secondary" size="sm">
                      Archiver la fiche
                    </Button>
                  </AskForm>
                ) : (
                  <form action={archiveRecipeAction}>
                    <FormPending />
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="archived" value={r.archivedAt ? "0" : "1"} />
                    <Button type="submit" variant="secondary" size="sm">
                      {r.archivedAt ? "Restaurer la fiche" : "Archiver la fiche"}
                    </Button>
                  </form>
                )
              }
            >
              Composition et prix
            </CardTitle>
            <RecipeForm {...opts} initial={recipeInitial(data)} />
          </Card>
        </div>
      </>
    );
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title={r.name}
        meta={`${category?.name ?? COURSES.find((c) => c.code === r.course)?.label ?? r.course} · ${frDecimal(r.portions)} portion${frDecimal(r.portions) === "1" ? "" : "s"}${r.yieldQuantity ? ` · rendement ${frDecimal(r.yieldQuantity)} ${r.yieldUnit}` : ""}${r.archivedAt ? " · archivée" : ""}`}
        actions={
          // Tous les boutons visibles : au téléphone, « Imprimer » et « Dupliquer » étaient hors de l'écran, sans indice (C03-168).
          <div className="flex flex-wrap items-center gap-2 print:hidden" data-recipe-actions>
            {canManage && opts && (
              <Link href={`/menus/${r.id}?modifier=1`} className={buttonClass("primary", "sm")} data-recipe-edit>
                <Pencil className="h-4 w-4" /> Modifier
              </Link>
            )}
            <Link href={`/menus/${r.id}/fabrication`} className={buttonClass("secondary", "sm")}>
              <ChefHat className="h-4 w-4" /> Fiche de fabrication
            </Link>
            {hasPermission(s.ctx, "stock.manage") && r.course !== "preparation" && (
              <Link href={`/menus/repas-personnel?fiche=${r.id}`} className={buttonClass("secondary", "sm")}>
                <UtensilsCrossed className="h-4 w-4" /> Repas du personnel
              </Link>
            )}
            <PrintButton pdf={`/menus/${r.id}/pdf`} />
            {canManage && (
              <form action={duplicateRecipeAction}>
                <FormPending />
                <input type="hidden" name="id" value={r.id} />
                <Button type="submit" variant="secondary" size="sm">
                  <Copy className="h-4 w-4" /> Dupliquer
                </Button>
              </form>
            )}
          </div>
        }
      />
      {sp.cree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche technique créée." />
        </div>
      )}
      {sp.photo === "erreur" && (
        <div className="mb-4">
          <Alert tone="warning" title="La photo du plat n'a pas été enregistrée.">
            Ajoutez-la à nouveau ci-dessous (JPEG, PNG ou WebP).
          </Alert>
        </div>
      )}
      {sp.enregistree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche technique enregistrée." />
        </div>
      )}
      {(cost.cycle || cost.tooDeep) && (
        <div className="mb-4">
          <Alert
            tone="danger"
            title={
              cost.cycle ? "Cette fiche s'utilise elle-même via une préparation" : "Trop de niveaux de préparations"
            }
          >
            Le coût ne peut pas être calculé : retirez la préparation en cause.
          </Alert>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <div className="min-w-0 space-y-6">
          {photoId && (
            <Card>
              <RecipePhoto recipeId={r.id} name={r.name} photoUrl={`/media/${photoId}`} canManage={false} />
            </Card>
          )}
          <Card>
            <CardTitle hint="Au dernier prix d'achat connu">Coût de revient</CardTitle>
            <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm" data-recipe-cost-main>
              <dt className="font-medium">Coût par portion</dt>
              <dd className="num text-right font-medium">
                {cost.costPerPortion ? formatEUR(cost.costPerPortion) : "Donnée manquante"}
              </dd>
              <dt className="text-muted">Prix de vente TTC</dt>
              <dd className="num text-right">
                {r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : "Non renseigné"}
              </dd>
              <dt className="font-medium">Coût nourriture</dt>
              <dd className="num text-right">
                {cost.foodCostPct ? (
                  <Badge tone={cost.foodCostPct.gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}>
                    {pct(cost.foodCostPct)}
                  </Badge>
                ) : (
                  "—"
                )}
              </dd>
              <dt className="font-medium">Prix minimum conseillé TTC</dt>
              <dd
                className="num text-right font-medium"
                title={
                  suggestion
                    ? `${formatEUR(suggestion.ht.round())} HT, pour ${pct(new D(margin))} de marge brute`
                    : undefined
                }
              >
                {suggestion ? formatEUR(suggestion.ttcRounded) : "—"}
              </dd>
            </dl>
            <details className="mt-3 text-sm" data-recipe-cost-more>
              <summary className="cursor-pointer text-meta font-medium text-muted">Plus de détails</summary>
              <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-2">
                <dt className="text-muted">Coût matière total</dt>
                <dd className="num text-right">{cost.totalCost ? formatEUR(cost.totalCost) : "Donnée manquante"}</dd>
                {r.yieldQuantity && cost.totalCost && (
                  <>
                    <dt className="text-muted">Coût par {r.yieldUnit}</dt>
                    <dd className="num text-right">{formatEUR(cost.totalCost.div(r.yieldQuantity))}</dd>
                  </>
                )}
                <dt className="text-muted">Prix de vente HT (TVA {formatVatRate(r.vatRate)})</dt>
                <dd className="num text-right">{cost.sellingPriceHt ? formatEUR(cost.sellingPriceHt) : "—"}</dd>
                <dt className="text-muted">Marge brute</dt>
                <dd className="num text-right">{grossMargin ? pct(grossMargin) : "—"}</dd>
                <dt className="text-muted">Coefficient multiplicateur</dt>
                <dd className="num text-right">
                  {cost.coefficient ? cost.coefficient.toString().replace(".", ",") : "—"}
                </dd>
                <dt className="text-muted">Marge HT par portion</dt>
                <dd className="num text-right">{cost.marginPerPortionHt ? formatEUR(cost.marginPerPortionHt) : "—"}</dd>
              </dl>
              <p className="mt-2 text-xs text-muted">
                Prix minimum conseillé : pour {pct(new D(margin))} de marge brute
                {r.targetMarginPct ? "" : " (valeur par défaut)"}, arrondi aux 10 centimes supérieurs.
              </p>
            </details>
            {cost.missingPrices > 0 && (
              <div className="mt-4">
                <Alert
                  tone="warning"
                  title={`${cost.missingPrices} ingrédient${cost.missingPrices > 1 ? "s" : ""} sans prix d'achat`}
                >
                  Saisissez une facture ou un prix catalogue sur la fiche produit (ou complétez la préparation) pour
                  obtenir le coût complet.
                </Alert>
              </div>
            )}
            {grossMargin && grossMargin.lt(margin) && (
              <div className="mt-4">
                <Alert tone="warning" title="Marge sous l'objectif">
                  Marge brute {pct(grossMargin)} pour un objectif de {pct(new D(margin))}
                  {suggestion ? ` : prix conseillé ${formatEUR(suggestion.ttcRounded)} TTC` : ""}.
                </Alert>
              </div>
            )}
            <p className="mt-3 text-xs text-muted">Estimation de gestion, non validée par la comptabilité.</p>
          </Card>
          <Card>
            <CardTitle hint="Ingrédients, préparations et ajouts de la cuisine">Allergènes</CardTitle>
            {!allergens.contains.length && !allergens.traces.length ? (
              <p className="text-sm text-muted">Aucun allergène déclaré. Vérifiez les fiches produits.</p>
            ) : (
              <div className="space-y-2 text-sm">
                {allergens.contains.length > 0 && (
                  <p>
                    <span className="mr-2 text-muted">Contient</span>
                    {allergens.contains.map((c) => (
                      <Badge key={c} tone="danger" className="mr-1 mb-1">
                        {allergenLabel(c)}
                      </Badge>
                    ))}
                  </p>
                )}
                {allergens.traces.length > 0 && (
                  <p>
                    <span className="mr-2 text-muted">Peut contenir des traces</span>
                    {allergens.traces.map((c) => (
                      <Badge key={c} tone="warning" className="mr-1 mb-1">
                        {allergenLabel(c)}
                      </Badge>
                    ))}
                  </p>
                )}
              </div>
            )}
          </Card>
          {nutrition && (
            <NutritionCard
              recipeId={r.id}
              data={nutrition}
              canChoose={canChooseFood}
              choosing={choosing}
              results={foodChoices}
              query={foodQuery}
            />
          )}
          {usedBy.length > 0 && (
            <Card>
              <CardTitle>Utilisée dans</CardTitle>
              <ul className="space-y-1 text-sm">
                {usedBy.map((u) => (
                  <li key={u.id}>
                    <Link href={`/menus/${u.id}`} className="text-accent hover:underline">
                      {u.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="min-w-0 space-y-6">
          <Card>
            <CardTitle>Ingrédients</CardTitle>
            {!lines.length ? (
              <p className="text-sm text-muted">Aucun ingrédient.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
                  <thead>
                    <tr>
                      <th>Ingrédient</th>
                      <th className="text-right">Quantité</th>
                      <th className="text-right">Prix HT</th>
                      <th className="text-right">Coût</th>
                      <th className="text-right">Part</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={l.line.id}>
                        <td>
                          {l.kind === "recipe" ? (
                            <Link href={`/menus/${l.line.subRecipeId}`} className="text-accent hover:underline">
                              {l.name}
                            </Link>
                          ) : (
                            l.name
                          )}
                          {l.kind === "recipe" && <Badge className="ml-2">préparation</Badge>}
                          {l.archived && (
                            <span className="ml-2" data-line-archived>
                              <Badge tone="warning">
                                {l.kind === "recipe" ? "archivée" : "archivé, plus proposé à la commande"}
                              </Badge>
                            </span>
                          )}
                        </td>
                        <td data-label="Quantité" className="num text-right">
                          {formatQuantity(l.line.quantity)} {unitLabel(l.line.unit, l.line.quantity)}
                          {l.line.wastePct && (
                            <span className="block text-xs text-muted" data-waste={l.line.wastePct}>
                              net · perte {frDecimal(l.line.wastePct)} % · brut{" "}
                              {formatQuantity(
                                new D(grossQuantity(l.line.quantity, l.line.wastePct))
                                  .toDecimalPlaces(3, D.ROUND_UP)
                                  .toString(),
                              )}
                            </span>
                          )}
                        </td>
                        <td data-label="Prix HT" className="num text-right">
                          {l.kind === "recipe" ? (
                            <span className="text-xs text-muted">voir la fiche</span>
                          ) : l.price ? (
                            <span
                              title={
                                l.price.source === "catalogue"
                                  ? "Prix catalogue (aucune facture)"
                                  : `${l.price.supplier}, facture du ${day(l.price.date)}`
                              }
                            >
                              {formatUnitPrice(l.price.price)} / {l.itemUnit}
                              {l.price.source === "catalogue" && <span className="ml-1 text-xs text-muted">cat.</span>}
                            </span>
                          ) : (
                            <span
                              data-manque="Aucun prix connu pour un ingrédient : ajoutez une facture, une réception ou une mercuriale."
                              className="text-warning"
                            >
                              Donnée manquante
                            </span>
                          )}
                        </td>
                        <td data-label="Coût" className="num text-right">
                          {/* Au téléphone, la part se lit à côté du coût : une ligne de moins par ingrédient. */}
                          <span>
                            {cost.lineCosts[i] ? formatEUR(cost.lineCosts[i]!.round()) : "—"}
                            {shares[i] && <span className="text-xs text-muted md:hidden"> {pct(shares[i]!)}</span>}
                          </span>
                        </td>
                        <td className="num text-right max-md:hidden!">
                          {shares[i] ? (
                            <span className="inline-flex items-center gap-2">
                              <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-surface-3 sm:inline-block">
                                <span
                                  className="block h-full bg-accent"
                                  style={{ width: `${shares[i]!.toNumber()}%` }}
                                />
                              </span>
                              {pct(shares[i]!)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          {versions.length > 0 && (
            <Card className="print:hidden">
              <CardTitle hint="Chaque vente compte la recette qui servait ce jour-là.">
                Versions de la composition
              </CardTitle>
              <ul className="space-y-1 text-sm" data-versions={versions.length}>
                {versions.map((v, i) => (
                  <li key={v.id} className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      <span className="font-medium">Version {v.version}</span>
                      {i === 0 && (
                        <Badge tone="success" className="ml-2">
                          en vigueur
                        </Badge>
                      )}
                    </span>
                    <span className="text-muted">
                      {v.effectiveFrom
                        ? `à partir du ${v.effectiveFrom.split("-").reverse().join("/")}`
                        : "composition d'origine"}{" "}
                      · {pluriel(frDecimal(v.portions), "portion")} · {pluriel(v.lineCount, "ingrédient")}
                      {v.createdBy ? ` · ${v.createdBy}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {(r.steps.length > 0 || r.method) && (
            <Card>
              <CardTitle>Fabrication</CardTitle>
              {r.steps.length > 0 && (
                <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                  {r.steps.map((st, i) => (
                    <li key={i} className="whitespace-pre-line">
                      {st}
                    </li>
                  ))}
                </ol>
              )}
              {r.method && (
                <>
                  <h3 className="mt-5 mb-1.5 text-body font-semibold text-fg">Notes</h3>
                  <p className="whitespace-pre-line text-sm text-muted">{r.method}</p>
                </>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
