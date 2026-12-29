/**
 * Menu engineering (v0.84, FIN-MENU-001, ADR-089) : popularité × marge unitaire sur coût matière, par type de plat.
 * Marge au prix d'achat actuel, composition des fiches en vigueur le jour de chaque vente (K-115) : estimation de gestion, pas un résultat comptable.
 * Droits : « recipes.view » ET « sales.view » (les prix moyens et marges révèlent le CA), chaque établissement contrôlé.
 */
import { isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { eq } from "drizzle-orm";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  Money,
  POPULARITY_FACTOR,
  classifyMenu,
  costRecipeGraph,
  normalizeLabelKey,
  type Figure,
  type MenuProductInput,
  type Period,
} from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { computeTheoreticalUnchecked, coverageFigure } from "@/lib/services/purchasing/sales-recipes";
import { COURSES } from "@/lib/services/purchasing/recipes-commun";
import { listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import { recipeCostItemsAtUnchecked, recipeCostItemsUnchecked } from "@/lib/services/purchasing/recipes-couts";
import { DomainError } from "@/lib/errors";

export class MenuEngineeringError extends DomainError {}

export const MENU_MENTIONS = [
  "Marge sur coût matière aux prix d'achat du mois de chaque vente : estimation de gestion, pas un résultat comptable (Pennylane reste la comptabilité officielle).",
  "Composition des fiches en vigueur le jour de chaque vente (versions), chiffrée au dernier prix d'achat connu à la fin du mois de la vente : une hausse de prix de novembre ne change pas la marge de juin.",
];

/** Mois civils d'une période, bornés à la période (FIN-014 : un prix par mois de vente). */
function monthChunks(from: string, to: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  let cur = from;
  while (cur <= to) {
    const [y, m] = cur.split("-").map(Number) as [number, number];
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    out.push({ from: cur, to: end < to ? end : to });
    cur = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  }
  return out;
}

export async function menuEngineering(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.view");
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!isCalendarDay(period.from) || !isCalendarDay(period.to) || period.from > period.to)
    throw new MenuEngineeringError("Période invalide.");
  const [theo, costItems, [org]] = await Promise.all([
    computeTheoreticalUnchecked(ctx, establishmentIds, period.from, period.to, dbx),
    recipeCostItemsUnchecked(ctx, dbx),
    dbx
      .select({ isDemo: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId)),
  ]);
  const mapped = [...new Set(theo.mappings.flatMap((m) => (m.recipeId ? [m.recipeId] : [])))];
  const recipes = await listRecipes(ctx, { includeArchived: true, ids: mapped }, dbx);
  const costs = new Map(recipes.map((r) => [r.recipe.id, r]));
  // Coût des portions vendues avec la version de fiche en vigueur sur chaque tranche (K-115) : Σ coût d'une portion × portions.
  // Prix à la date de vente (FIN-014) : chaque mois de vente est chiffré au dernier prix connu à la fin de ce mois.
  const chunks = monthChunks(period.from, period.to);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const perChunk =
    chunks.length === 1
      ? [{ chunk: chunks[0]!, theo }]
      : await Promise.all(
          chunks.map(async (chunk) => ({
            chunk,
            theo: await computeTheoreticalUnchecked(ctx, establishmentIds, chunk.from, chunk.to, dbx),
          })),
        );
  const fallbackItems = new Set<string>();
  const soldCost = new Map<string, { cost: Money; known: boolean; quantity: D }>();
  for (const { chunk, theo: t } of perChunk) {
    const priced = await recipeCostItemsAtUnchecked(ctx, chunk.to < today ? chunk.to : today, costItems, dbx);
    for (const id of priced.fallback) fallbackItems.add(id);
    for (const seg of t.segments) {
      const segCosts = costRecipeGraph(
        [...seg.graph.values()],
        priced.items,
        seg.mapped.map((m) => m.recipeId),
      );
      for (const m of seg.mapped) {
        const c = segCosts.get(m.recipeId)?.costPerPortion ?? null;
        const cur = soldCost.get(m.key) ?? { cost: Money.zero(), known: true, quantity: new D(0) };
        if (c === null) cur.known = false;
        else cur.cost = cur.cost.add(c.mul(m.portions));
        cur.quantity = cur.quantity.plus(m.quantity);
        soldCost.set(m.key, cur);
      }
    }
  }
  const mapByKey = new Map(theo.mappings.map((m) => [m.matchKey, m]));
  // Quantités et CA HT par produit vendu (libellés regroupés par clé normalisée).
  const agg = new Map<string, { label: string; quantity: D; revenue: Money }>();
  for (const s of theo.sales.sold) {
    const k = normalizeLabelKey(s.label);
    const cur = agg.get(k) ?? { label: s.label.trim(), quantity: new D(0), revenue: Money.zero() };
    cur.quantity = cur.quantity.plus(s.quantity);
    cur.revenue = cur.revenue.add(Money.of(s.amountHt));
    agg.set(k, cur);
  }
  const products: MenuProductInput[] = [];
  const notAnalysed: { label: string; reason: string }[] = [];
  /** Plats vendus sur la période mais retirés de la carte depuis (fiche archivée). */
  const retired = new Set<string>();
  for (const [key, p] of agg) {
    const m = mapByKey.get(key);
    if (!m) {
      notAnalysed.push({ label: p.label, reason: "sans fiche associée" });
      continue;
    }
    if (!m.recipeId) continue; // hors stock : pas un plat de la carte
    const r = costs.get(m.recipeId);
    if (!r) {
      notAnalysed.push({ label: p.label, reason: "fiche introuvable" });
      continue;
    }
    if (r.recipe.course === "preparation") {
      notAnalysed.push({ label: p.label, reason: "associé à une préparation de base" });
      continue;
    }
    const sc = soldCost.get(key);
    // Coût unitaire moyen des ventes de la période (versions) ; sinon coût actuel de la fiche.
    const unitCost =
      sc && sc.known && !sc.quantity.isZero()
        ? Money.of(sc.cost.amount.div(sc.quantity))
        : sc && !sc.known
          ? null
          : r.cost.costPerPortion
            ? r.cost.costPerPortion.mul(m.portionsPerSale ?? "1")
            : null;
    if (r.recipe.archivedAt) retired.add(key);
    products.push({
      key,
      label: p.label,
      group: r.recipe.course,
      quantity: p.quantity,
      revenueHt: p.revenue.amount,
      unitCost,
    });
  }
  const result = classifyMenu(products);
  const order = COURSES.map((c) => c.code as string);
  const groups = result.groups
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
    .map((g) => ({ ...g, label: COURSES.find((c) => c.code === g.group)?.label ?? g.group }));
  const coverage = await coverageFigure(ctx, theo, period, {}, dbx);
  const isDemo = !!org?.isDemo;
  const fig = (key: string, label: string, value: string | null, unit: Figure["unit"], formula: string): Figure => ({
    key,
    label,
    value,
    unit,
    status: value === null ? "missing" : "estimated",
    reliability: value === null ? "none" : coverage.reliability,
    formula,
    sources: [
      "Ventes importées, détaillées par produit",
      "Correspondances Ventes ↔ fiches",
      "Fiches techniques (version en vigueur à la date de vente, prix d'achat du mois de la vente)",
    ],
    period,
    lastSyncAt: theo.sales.lastSyncAt,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: fallbackItems.size
      ? [
          ...MENU_MENTIONS,
          `${pluriel(fallbackItems.size, "article")} sans prix d'achat connu à la date de vente : prix actuel utilisé.`,
        ]
      : MENU_MENTIONS,
    isDemo,
  });
  const groupFigures = groups.map((g) => ({
    group: g.group,
    margin: fig(
      `menu.${g.group}.margin_threshold`,
      `${g.label} : marge unitaire moyenne pondérée`,
      g.marginThreshold?.toFixed() ?? null,
      "EUR",
      "Σ (marge unitaire × quantité) ÷ Σ quantité, produits classables du groupe",
    ),
    popularity: fig(
      `menu.${g.group}.popularity_threshold`,
      `${g.label} : seuil de popularité`,
      g.popularityThreshold ? g.popularityThreshold.times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1) : null,
      "percent",
      `${POPULARITY_FACTOR.times(100).toString()} % ÷ nombre de produits classables (règle des 70 %)`,
    ),
    count: fig(
      `menu.${g.group}.count`,
      `${g.label} : produits classés`,
      String(g.items.filter((i) => i.quadrant).length),
      "count",
      "Produits vendus associés à une fiche, coût connu, groupe d'au moins 2 produits",
    ),
  }));
  return {
    groups,
    groupFigures,
    retired,
    excluded: result.excluded,
    notAnalysed: notAnalysed.sort((a, b) => a.label.localeCompare(b.label, "fr")),
    coverage,
    mentions: MENU_MENTIONS,
    hasSales: theo.sales.sold.length > 0,
  };
}
