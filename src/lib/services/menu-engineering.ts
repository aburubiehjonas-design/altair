/**
 * Menu engineering (v0.84, FIN-MENU-001, ADR-089) : popularité × marge unitaire sur coût matière, par type de plat.
 * Marge au prix d'achat actuel appliquée aux ventes passées (K-115) : estimation de gestion, pas un résultat comptable.
 * Droits : « recipes.view » ET « sales.view » (les prix moyens et marges révèlent le CA), chaque établissement contrôlé.
 */
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { eq } from "drizzle-orm";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, POPULARITY_FACTOR, classifyMenu, normalizeLabelKey, type Figure, type MenuProductInput, type Period } from "@/lib/finance";
import { requireEstablishment } from "./scope";
import { computeTheoreticalUnchecked, coverageFigure } from "./sales-recipes";
import { COURSES, listRecipes } from "./stock";

export class MenuEngineeringError extends Error {}

export const MENU_MENTIONS = [
  "Marge sur coût matière au prix d'achat actuel : estimation de gestion, pas un résultat comptable (Pennylane reste la comptabilité officielle).",
  "Coût actuel des fiches appliqué à des ventes passées : une hausse de prix récente réduit la marge de toute la période.",
];

export async function menuEngineering(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period.from) || !/^\d{4}-\d{2}-\d{2}$/.test(period.to) || period.from > period.to) throw new MenuEngineeringError("Période invalide.");
  const [theo, recipes, [org]] = await Promise.all([
    computeTheoreticalUnchecked(ctx, establishmentIds, period.from, period.to, dbx),
    listRecipes(ctx, { includeArchived: true }, dbx),
    dbx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId)),
  ]);
  const costs = new Map(recipes.map((r) => [r.recipe.id, r]));
  const mapByKey = new Map(theo.mappings.map((m) => [m.matchKey, m]));
  // Quantités et CA HT par produit vendu (libellés regroupés par clé normalisée).
  const agg = new Map<string, { label: string; quantity: D; revenue: Money }>();
  for (const s of theo.sales.sold) {
    const k = normalizeLabelKey(s.label);
    const cur = agg.get(k) ?? { label: s.label.trim(), quantity: new D(0), revenue: Money.zero() };
    cur.quantity = cur.quantity.plus(s.quantity); cur.revenue = cur.revenue.add(Money.of(s.amountHt));
    agg.set(k, cur);
  }
  const products: MenuProductInput[] = [];
  const notAnalysed: { label: string; reason: string }[] = [];
  for (const [key, p] of agg) {
    const m = mapByKey.get(key);
    if (!m) { notAnalysed.push({ label: p.label, reason: "sans fiche associée" }); continue; }
    if (!m.recipeId) continue; // hors stock : pas un plat de la carte
    const r = costs.get(m.recipeId);
    if (!r) { notAnalysed.push({ label: p.label, reason: "fiche introuvable" }); continue; }
    if (r.recipe.course === "preparation") { notAnalysed.push({ label: p.label, reason: "associé à une préparation de base" }); continue; }
    const unitCost = r.cost.costPerPortion ? r.cost.costPerPortion.mul(m.portionsPerSale ?? "1") : null;
    products.push({ key, label: p.label, group: r.recipe.course, quantity: p.quantity, revenueHt: p.revenue.amount, unitCost });
  }
  const result = classifyMenu(products);
  const order = COURSES.map((c) => c.code as string);
  const groups = result.groups.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
    .map((g) => ({ ...g, label: COURSES.find((c) => c.code === g.group)?.label ?? g.group }));
  const coverage = await coverageFigure(ctx, theo, period, {}, dbx);
  const isDemo = !!org?.isDemo;
  const fig = (key: string, label: string, value: string | null, unit: Figure["unit"], formula: string): Figure => ({
    key, label, value, unit, status: value === null ? "missing" : "estimated", reliability: value === null ? "none" : coverage.reliability, formula,
    sources: ["Ventes importées (format v2)", "Correspondances Ventes ↔ fiches", "Fiches techniques (coût actuel)"], period, lastSyncAt: theo.sales.lastSyncAt,
    computedAt: new Date().toISOString(), validation: "not_validated", evidence: [], warnings: MENU_MENTIONS, isDemo,
  });
  const groupFigures = groups.map((g) => ({
    group: g.group,
    margin: fig(`menu.${g.group}.margin_threshold`, `${g.label} : marge unitaire moyenne pondérée`, g.marginThreshold?.toFixed() ?? null, "EUR", "Σ (marge unitaire × quantité) ÷ Σ quantité, produits classables du groupe"),
    popularity: fig(`menu.${g.group}.popularity_threshold`, `${g.label} : seuil de popularité`, g.popularityThreshold ? g.popularityThreshold.times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1) : null, "percent", `${POPULARITY_FACTOR.times(100).toString()} % ÷ nombre de produits classables (règle des 70 %)`),
    count: fig(`menu.${g.group}.count`, `${g.label} : produits classés`, String(g.items.filter((i) => i.quadrant).length), "count", "Produits vendus associés à une fiche, coût connu, groupe d'au moins 2 produits"),
  }));
  return { groups, groupFigures, excluded: result.excluded, notAnalysed: notAnalysed.sort((a, b) => a.label.localeCompare(b.label, "fr")), coverage, mentions: MENU_MENTIONS, hasSales: theo.sales.sold.length > 0 };
}
