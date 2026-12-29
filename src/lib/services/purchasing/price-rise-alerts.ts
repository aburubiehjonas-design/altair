/**
 * Alertes de hausse de prix (v0.397, lot Achats 5) : pour chaque produit en hausse au-delà du seuil réglé,
 * le surcoût annuel, les fiches techniques et les plats dont la marge baisse, un fournisseur moins cher s'il est connu,
 * et un brouillon d'e-mail de négociation. Le brouillon n'est JAMAIS envoyé par ALTAIR : la personne le relit, le copie
 * ou l'ouvre dans sa propre messagerie et l'envoie elle-même. Lecture seule (aucune écriture, donc aucun audit).
 * Textes produits par modèle à partir des chiffres d'ALTAIR, sans service d'IA payant.
 */
import { unitCount } from "@/lib/format/quantite";
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  cheaperSupplier,
  costRecipeGraph,
  recipesAround,
  MATCH_THRESHOLD,
  labelSimilarity,
  normalizeStockPrice,
  potentialSaving,
  recipeRiseImpact,
  toDecimal,
  totalRiseImpact,
  type Figure,
  type GraphItem,
  type RecipeRiseImpact,
} from "@/lib/finance";
import { negotiationEmail } from "@/lib/intelligence/actions";
import { organizationPriceRises, type PriceRiseRow } from "@/lib/services/purchasing/price-rises";
import { offerComparisons } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { loadRecipeGraphUnchecked } from "@/lib/services/purchasing/recipes-graphe";
import { recipeCostItemsUnchecked } from "@/lib/services/purchasing/recipes-couts";

export interface RiseRecipe {
  id: string;
  name: string;
  isDish: boolean;
  impact: RecipeRiseImpact;
}
export interface RiseCheaper {
  supplierId: string;
  supplierName: string;
  label: string | null;
  normalized: D;
  currentNormalized: D;
  baseLabel: string;
  gapPct: D;
  saving: Figure;
}
export interface RiseDraft {
  to: string;
  /** null : aucun fournisseur connu pour ce prix (prix catalogue sans fournisseur, facture sans nom). */
  supplierName: string | null;
  subject: string;
  text: string;
}
export interface PriceRiseAlert {
  row: PriceRiseRow;
  /** Fiches touchées (plats d'abord, puis préparations) ; null sans le droit « recipes.view ». */
  recipes: RiseRecipe[] | null;
  cheaper: RiseCheaper | null;
  /** Fournisseur du prix de référence quand ce n'est pas celui du dernier prix : changement de fournisseur, pas une hausse de tarif. */
  previousSupplier: string | null;
  draft: RiseDraft;
}

/** Libellés mis à la place d'un fournisseur inconnu par la lecture des prix : jamais le destinataire d'un e-mail. */
const NO_SUPPLIER = new Set(["Prix catalogue", "Facture Pennylane"]);

/** Prix unitaire : sans zéros inutiles, au moins 2 décimales, virgule française. */
const price = (v: D | string) => {
  const d = toDecimal(v).toDecimalPlaces(4);
  return (d.decimalPlaces() < 2 ? d.toFixed(2) : d.toString()).replace(".", ",");
};

/** Plus gros surcoût annuel d'abord ; sans impact chiffrable, par hausse décroissante. */
const byYearlyCost = (a: PriceRiseRow, b: PriceRiseRow) => {
  const val = (f: Figure) => (f.value === null ? null : new D(f.value));
  const x = val(a.impact),
    y = val(b.impact);
  if (x && y) return y.comparedTo(x);
  if (x || y) return x ? -1 : 1;
  return (b.measure.pct ?? new D(0)).comparedTo(a.measure.pct ?? new D(0));
};

/** Produits en hausse au-delà du seuil, dans l'ordre des alertes, sans fiches ni offres : assez pour l'accueil (C10-056). */
export async function alertingPriceRises(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const { rows, control } = await organizationPriceRises(ctx, today, {}, dbx);
  return {
    rising: rows.filter((r) => r.alert && r.measure.reference && r.measure.current).sort(byYearlyCost),
    control,
  };
}

/**
 * Fiches touchées par une hausse : coût calculé deux fois, au prix actuel puis avec le seul produit en hausse remis à son
 * prix de référence. null sans le droit « recipes.view ».
 */
async function riseRecipes(ctx: AccessContext, dbx: DB): Promise<((row: PriceRiseRow) => RiseRecipe[]) | null> {
  if (!hasPermission(ctx, "recipes.view")) return null;
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const around = recipesAround(graph.map((g) => ({ ...g.recipe, lines: g.lines })));
  const items: Map<string, GraphItem> = graph.length ? await recipeCostItemsUnchecked(ctx, dbx) : new Map();
  const active = graph.filter((g) => !g.recipe.archivedAt);
  // Une seule copie des prix, où seul le produit en hausse change le temps du calcul (il y en avait deux par produit).
  const trial = new Map(items);

  return (row) => {
    const m = row.measure;
    const recipes: RiseRecipe[] = [];
    const near = active.length ? around(row.item.id) : [];
    const it = items.get(row.item.id);
    if (!near.length || !it) return recipes;
    const after = costRecipeGraph(near, trial.set(row.item.id, { ...it, price: m.current!.price }));
    const before = costRecipeGraph(near, trial.set(row.item.id, { ...it, price: m.reference!.price }));
    trial.set(row.item.id, it);
    for (const g of active) {
      const a = after.get(g.recipe.id),
        b = before.get(g.recipe.id);
      const impact = a && b ? recipeRiseImpact(b, a) : null;
      if (impact)
        recipes.push({ id: g.recipe.id, name: g.recipe.name, isDish: g.recipe.sellingPriceTtc !== null, impact });
    }
    return recipes.sort(
      (x, y) =>
        Number(y.isDish) - Number(x.isDish) ||
        y.impact.extraPerPortion.compare(x.impact.extraPerPortion) ||
        x.name.localeCompare(y.name, "fr"),
    );
  };
}

/** Produits en hausse et fiches touchées, sans offres concurrentes ni brouillons d'e-mail : assez pour Mon argent (C10-081). */
export async function priceRiseRecipes(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  const { rising } = await alertingPriceRises(ctx, today, dbx);
  const recipesOf = rising.length ? await riseRecipes(ctx, dbx) : null;
  return rising.map((row) => ({ row, recipes: recipesOf ? recipesOf(row) : null }));
}

export async function priceRiseAlerts(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  const { rising, control } = await alertingPriceRises(ctx, today, dbx);
  const [org] = await dbx
    .select({ name: schema.organizations.name, isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const computedAt = new Date().toISOString();
  if (!rising.length)
    return { alerts: [] as PriceRiseAlert[], control, total: totalRiseImpact([], today, !!org?.isDemo, computedAt) };

  const [me] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, ctx.userId));
  const suppliers = await dbx
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      email: schema.suppliers.email,
      contactName: schema.suppliers.contactName,
    })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt)));
  const supplierByName = new Map(suppliers.map((s) => [s.name.trim().toLowerCase(), s]));
  const comparisons = await offerComparisons(
    ctx,
    rising.map((r) => r.item.id),
    dbx,
  );

  const recipesOf = await riseRecipes(ctx, dbx);

  const alerts = rising.map((row): PriceRiseAlert => {
    const m = row.measure;
    const recipes = recipesOf ? recipesOf(row) : null;

    const supplier = supplierByName.get((m.current!.supplier ?? "").trim().toLowerCase()) ?? null;
    let cheaper: RiseCheaper | null = null;
    const c = comparisons.get(row.item.id);
    if (c) {
      const currentNormalized = normalizeStockPrice(m.current!.price, row.item.unit, c.base);
      const alt = cheaperSupplier(
        c.rows.map((r) => ({
          supplierId: r.offer.offer.supplierId,
          supplierName: r.offer.supplierName,
          label: r.offer.offer.label,
          normalized: r.normalized,
          excluded: !!r.offer.excluded,
        })),
        { supplierId: supplier?.id ?? null, supplierName: m.current!.supplier ?? null, normalized: currentNormalized },
      );
      if (alt && currentNormalized) {
        cheaper = {
          supplierId: alt.supplierId,
          supplierName: alt.supplierName,
          label: alt.label,
          normalized: alt.normalized,
          currentNormalized,
          baseLabel: c.base.label,
          gapPct: alt.gapPct,
          saving: potentialSaving({
            lastPaidNormalized: currentNormalized,
            best: alt.normalized,
            quantity12mInBase: c.quantity12mInBase,
            unitChanged: c.unitChanged,
            baseLabel: c.base.label,
            firstPurchaseDate: row.firstPurchaseDate,
            today,
            isDemo: !!org?.isDemo,
            computedAt,
          }),
        };
      }
    }

    const known = (n: string | null | undefined) => (n && !NO_SUPPLIER.has(n) ? n.trim() : null);
    const supplierName = supplier?.name ?? known(m.current!.supplier);
    // « METRO FRANCE » sur la facture et « Metro » dans la liste : le même fournisseur.
    const before = known(m.reference!.supplier);
    const previousSupplier =
      before && supplierName && labelSimilarity(before, supplierName) < MATCH_THRESHOLD ? before : null;
    const mail = negotiationEmail({
      reason: previousSupplier || !before || !supplierName ? "changement" : "hausse",
      contactName: supplier?.contactName ?? null,
      itemName: row.item.name,
      unit: row.item.unit,
      previousPrice: price(m.reference!.price),
      previousDate: m.reference!.date,
      currentPrice: price(m.current!.price),
      currentDate: m.current!.date,
      risePct: m.pct ? m.pct.toString().replace(".", ",") : null,
      yearlyQuantity: row.quantity12m.gt(0) ? unitCount(row.quantity12m.toDecimalPlaces(1), row.item.unit) : null,
      competingOffer: cheaper ? { price: price(cheaper.normalized), baseLabel: cheaper.baseLabel } : null,
      restaurant: org?.name ?? "",
      signature: me?.name ?? "",
    });
    return {
      row,
      recipes,
      cheaper,
      previousSupplier,
      draft: { to: supplier?.email ?? "", supplierName, subject: mail.subject, text: mail.text },
    };
  });

  return {
    alerts,
    control,
    total: totalRiseImpact(
      rising.map((r) => r.impact),
      today,
      !!org?.isDemo,
      computedAt,
    ),
  };
}
