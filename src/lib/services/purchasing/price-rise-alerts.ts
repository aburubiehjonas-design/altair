/**
 * Alertes de hausse de prix (v0.397, lot Achats 5) : pour chaque produit en hausse au-delà du seuil réglé,
 * le surcoût annuel, les fiches techniques et les plats dont la marge baisse, un fournisseur moins cher s'il est connu,
 * et un brouillon d'e-mail de négociation. Le brouillon n'est JAMAIS envoyé par ALTAIR : la personne le relit, le copie
 * ou l'ouvre dans sa propre messagerie et l'envoie elle-même. Lecture seule (aucune écriture, donc aucun audit).
 * Textes produits par modèle à partir des chiffres d'ALTAIR, sans service d'IA payant.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  cheaperSupplier,
  costRecipeGraph,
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
import { offerComparisons } from "@/lib/services/purchasing/supplier-offers";
import { loadRecipeGraphUnchecked, recipeCostItemsUnchecked } from "@/lib/services/purchasing/recipes";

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
  supplierName: string;
  subject: string;
  text: string;
}
export interface PriceRiseAlert {
  row: PriceRiseRow;
  /** Fiches touchées (plats d'abord, puis préparations) ; null sans le droit « recipes.view ». */
  recipes: RiseRecipe[] | null;
  cheaper: RiseCheaper | null;
  draft: RiseDraft;
}

/** Prix unitaire : sans zéros inutiles, au moins 2 décimales, virgule française. */
const price = (v: D | string) => {
  const d = toDecimal(v).toDecimalPlaces(4);
  return (d.decimalPlaces() < 2 ? d.toFixed(2) : d.toString()).replace(".", ",");
};
const qty = (d: D) => d.toDecimalPlaces(1).toString().replace(".", ",");

export async function priceRiseAlerts(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const { rows, control } = await organizationPriceRises(ctx, today, {}, dbx);
  const rising = rows.filter((r) => r.alert && r.measure.reference && r.measure.current);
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

  // Fiches techniques : coût calculé deux fois, au prix actuel puis avec le seul produit en hausse remis à son prix de référence.
  const canRecipes = hasPermission(ctx, "recipes.view");
  const graph = canRecipes ? await loadRecipeGraphUnchecked(ctx, dbx) : [];
  const graphRecipes = graph.map((g) => ({ ...g.recipe, lines: g.lines }));
  const items: Map<string, GraphItem> =
    canRecipes && graph.length ? await recipeCostItemsUnchecked(ctx, dbx) : new Map();
  const active = graph.filter((g) => !g.recipe.archivedAt);

  const alerts = rising.map((row): PriceRiseAlert => {
    const m = row.measure;
    let recipes: RiseRecipe[] | null = null;
    if (canRecipes) {
      recipes = [];
      const uses = active.length && graph.some((g) => g.lines.some((l) => l.itemId === row.item.id));
      const it = items.get(row.item.id);
      if (uses && it) {
        const after = costRecipeGraph(
          graphRecipes,
          new Map(items).set(row.item.id, { ...it, price: m.current!.price }),
        );
        const before = costRecipeGraph(
          graphRecipes,
          new Map(items).set(row.item.id, { ...it, price: m.reference!.price }),
        );
        for (const g of active) {
          const a = after.get(g.recipe.id),
            b = before.get(g.recipe.id);
          const impact = a && b ? recipeRiseImpact(b, a) : null;
          if (impact)
            recipes.push({ id: g.recipe.id, name: g.recipe.name, isDish: g.recipe.sellingPriceTtc !== null, impact });
        }
        recipes.sort(
          (x, y) =>
            Number(y.isDish) - Number(x.isDish) ||
            y.impact.extraPerPortion.compare(x.impact.extraPerPortion) ||
            x.name.localeCompare(y.name, "fr"),
        );
      }
    }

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
            baseLabel: c.base.label,
            firstPurchaseDate: row.firstPurchaseDate,
            today,
            isDemo: !!org?.isDemo,
            computedAt,
          }),
        };
      }
    }

    const supplierName = supplier?.name ?? m.current!.supplier ?? "Fournisseur";
    const mail = negotiationEmail({
      reason: "hausse",
      supplierName,
      contactName: supplier?.contactName ?? null,
      itemName: row.item.name,
      unit: row.item.unit,
      previousPrice: price(m.reference!.price),
      previousDate: m.reference!.date,
      currentPrice: price(m.current!.price),
      currentDate: m.current!.date,
      risePct: m.pct ? m.pct.toString().replace(".", ",") : null,
      yearlyQuantity: row.quantity12m.gt(0) ? `${qty(row.quantity12m)} ${row.item.unit}` : null,
      competingOffer: cheaper ? { price: price(cheaper.normalized), baseLabel: cheaper.baseLabel } : null,
      restaurant: org?.name ?? "",
      signature: me?.name ?? "",
    });
    return {
      row,
      recipes,
      cheaper,
      draft: { to: supplier?.email ?? "", supplierName, subject: mail.subject, text: mail.text },
    };
  });

  // Plus gros surcoût annuel d'abord ; sans impact chiffrable, par hausse décroissante.
  const val = (f: Figure) => (f.value === null ? null : new D(f.value));
  alerts.sort((a, b) => {
    const x = val(a.row.impact),
      y = val(b.row.impact);
    if (x && y) return y.comparedTo(x);
    if (x || y) return x ? -1 : 1;
    return (b.row.measure.pct ?? new D(0)).comparedTo(a.row.measure.pct ?? new D(0));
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
