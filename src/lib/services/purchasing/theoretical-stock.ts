/**
 * Stock théorique, écart théorique / réel et rotation (v0.84, FIN-STOCK-005 à 007, ADR-089).
 * Calculé à la lecture, chiffre séparé : ne remplace jamais le stock compté ; l'état et les quantités à commander ne basculent
 * sur le théorique que si l'établissement l'a choisi (K-118, réglage « Base du stock », défaut : compté).
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { anyUuid } from "@/lib/db/uuid-list";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, isNull, lte, max, min, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  Money,
  addDays,
  consumptionGap,
  daysOfCover,
  formatEUR,
  turnover,
  valueStock,
  valuationLabel,
  type DataStatus,
  type Figure,
  type Period,
  type Reliability,
} from "@/lib/finance";
import { allFor } from "@/lib/db/concurrency";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { garder } from "@/lib/web/saisie-fusion";
import { requireEstablishment } from "@/lib/services/core/scope";
import { COMP_LOSS_REASONS, stockLevels, type StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { stockMovementsUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import {
  computeTheoreticalUnchecked,
  coverageFigure,
  THEORETICAL_MENTION,
} from "@/lib/services/purchasing/sales-recipes";
import { consumptionBetween, lastPricesUnchecked } from "@/lib/services/purchasing/stock";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import { DomainError } from "@/lib/errors";
import { emptyOpenDays } from "@/lib/home/late-sales";

export class TheoreticalStockError extends DomainError {}

/** Fenêtre par défaut de la consommation moyenne journalière (paramètre de méthode, FIN-STOCK-007). */
export const DEFAULT_LOOKBACK_DAYS = 28;
/** Au-delà de ce nombre de jours sans vente v2 importée avant la date de calcul, aucune alerte de surstock (stock théorique surestimé). */
export const SALES_STALE_DAYS = 7;
const RELIABILITY_ORDER: Reliability[] = ["high", "medium", "low", "none"];
const weakest = (xs: Reliability[]): Reliability =>
  xs.reduce<Reliability>((w, r) => (RELIABILITY_ORDER.indexOf(r) > RELIABILITY_ORDER.indexOf(w) ? r : w), "high");
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const day = (d: string) => d.split("-").reverse().join("/");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

const eurFigure = (
  key: string,
  label: string,
  value: Money | null,
  period: Period,
  formula: string,
  sources: string[],
  reliability: Reliability,
  isDemo: boolean,
  warnings: string[] = [],
  status: DataStatus = "estimated",
): Figure => ({
  key,
  label,
  value: value ? value.toFixed() : null,
  unit: "EUR",
  status: value === null ? "missing" : status,
  reliability: value === null ? "none" : reliability,
  formula,
  sources,
  period,
  lastSyncAt: null,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings,
  isDemo,
});

/** Consommation théorique d'un établissement sur [from ; to] (FIN-STOCK-004), avec sa Figure de couverture. */
export async function theoreticalFor(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await computeTheoreticalUnchecked(ctx, [establishmentId], from, to, dbx);
  return { ...r, coverage: await coverageFigure(ctx, r, { from, to }, {}, dbx) };
}

/**
 * Repas du personnel saisis depuis les fiches. Ils ne sortent pas du stock théorique (K-298 : le plat peut déjà passer en offert
 * dans la caisse), mais l'écart « inexpliqué » le dit : sans cela, il faisait penser à du gaspillage ou à un vol.
 */
async function staffMealsNote(ctx: AccessContext, establishmentId: string, period: Period, dbx: DB): Promise<string[]> {
  const M = schema.staffMeals;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${M.totalCost}), 0)::text` })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.establishmentId, establishmentId),
        gte(M.mealDate, period.from),
        lte(M.mealDate, period.to),
        isNull(M.cancelledAt),
      ),
    );
  if (!r?.n) return [];
  const cost = Money.of(r.cost);
  return [
    `${pluriel(r.n, "repas du personnel servi", "repas du personnel servis")} sur la période${cost.isZero() ? "" : ` (${formatEUR(cost)} de coût matière)`} : non déduit${r.n > 1 ? "s" : ""}, ${r.n > 1 ? "ils expliquent" : "il explique"} une partie de l'écart si la caisse ne ${r.n > 1 ? "les" : "l'"} a pas enregistré${r.n > 1 ? "s" : ""}.`,
  ];
}

/* ───────────── Écart théorique / réel (FIN-STOCK-006) ───────────── */

export interface GapRow {
  item: { id: string; name: string; unit: string; category: string };
  /** Entrées nettes : achats + transferts reçus − transferts envoyés. */
  opening: D;
  purchased: D;
  closing: D;
  lost: D;
  /** Dont transferts entre établissements (reçus − envoyés). */
  transfers: D;
  actual: D;
  theoretical: D | null;
  unexplained: D | null;
  covered: boolean;
  unitCost: D | null;
  values: { actual: Money | null; lost: Money | null; theoretical: Money | null; unexplained: Money | null };
  rotation: D | null;
  daysOfStock: D | null;
  reliability: Reliability;
  warnings: string[];
  /**
   * Compté à l'inventaire initial mais laissé vide à l'inventaire final (vide = non compté, 0 = absent) : stock final
   * inconnu. Exclu des totaux (audit Achats du 21/12/2026, 4 tours) : compté comme 0, un inventaire partiel validé
   * transformait tout le stock non recompté en consommation (ratio matière faux de plusieurs milliers d'euros).
   */
  uncountedAtClose: boolean;
  countedAtOpen: boolean;
  countedAtClose: boolean;
  /** Inventaire initial compté dans l'ancienne unité (fût, avant le passage au litre) : ces nombres ne sont pas des litres. */
  openingOldUnit: boolean;
  /** Inventaire final aussi : montants justes (3 fûts à 51 €), mais ni quantité ni écart avec des fiches en litres (C12-171). */
  closingOldUnit: boolean;
}

/**
 * Écart théorique / réel entre deux inventaires validés du même établissement, par produit, valorisé au coût unitaire figé
 * de l'inventaire final (méthode de l'organisation). Totaux en Figures EUR « estimées ».
 */
/** Avertissement des produits comptés au début mais pas à la fin (exclus des totaux, vide = non compté). */
export function uncountedCloseWarning(n: number, closingDate: string): string[] {
  return n
    ? [
        `${pluriel(n, "produit compté à l'inventaire de début mais laissé vide", "produits comptés à l'inventaire de début mais laissés vides")} le ${day(closingDate)} : stock final inconnu, hors du total. À compter (0 si épuisé) pour un chiffre complet.`,
      ]
    : [];
}

/**
 * Produits absents d'un inventaire dont l'absence fausse la consommation sans l'exclure des totaux (audit 360°, C03-003) :
 * acheté mais compté ni au début ni à la fin (tout l'achat passe en consommation), ou compté à la fin sans l'être au début
 * alors qu'il n'a pas été acheté (stock de départ pris à 0). Le montant concerné est dit, le total n'est pas corrigé.
 */
export function uncountedPurchaseWarnings(
  rows: Pick<GapRow, "opening" | "closing" | "purchased" | "actual" | "countedAtOpen" | "countedAtClose" | "values">[],
): string[] {
  const never = rows.filter((r) => !r.countedAtOpen && !r.countedAtClose && r.purchased.gt(0));
  const appeared = rows.filter((r) => !r.countedAtOpen && r.countedAtClose && r.actual.lt(0));
  const value = Money.sum(never.map((r) => r.values.actual).filter((v): v is Money => v !== null)).round();
  return [
    ...(never.length
      ? [
          `${pluriel(never.length, "produit acheté mais compté dans aucun des deux inventaires", "produits achetés mais comptés dans aucun des deux inventaires")} : tout l'achat est pris comme consommé${value.isZero() ? "" : ` (${formatEUR(value)} HT)`}. Consommation surestimée s'il en reste en stock.`,
        ]
      : []),
    ...(appeared.length
      ? [
          `${pluriel(appeared.length, "produit compté à la fin mais pas au début, sans achat suffisant", "produits comptés à la fin mais pas au début, sans achat suffisant")} : stock de départ pris à 0, consommation sous-estimée.`,
        ]
      : []),
  ];
}

/** Inventaire de fin partiel : plus de la moitié des produits comptés au début laissés vides à la fin. */
export const isClosingIncomplete = (uncounted: number, countedAtOpening: number) =>
  countedAtOpening > 0 && uncounted * 2 > countedAtOpening;

/** Lecture des jours de fermeture habituels : six semaines avant le premier inventaire. */
const HABIT_DAYS = 42;
/**
 * Jours d'ouverture habituels sans aucune vente reçue entre deux inventaires (C19-127) : ce qui a été vendu ces jours-là
 * manque au théorique et passait pour un écart inexpliqué. Dates seulement, aucun montant : le droit « stock » suffit.
 */
async function daysWithoutSales(ctx: AccessContext, establishmentId: string, period: Period, dbx: DB) {
  const yesterday = addDays(today(), -1);
  const to = period.to < yesterday ? period.to : yesterday;
  if (to < period.from) return 0;
  const S = schema.salesEntries;
  const [sold, closed] = await allFor(dbx, [
    () =>
      dbx
        .selectDistinct({ day: S.businessDate })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            eq(S.establishmentId, establishmentId),
            gte(S.businessDate, addDays(period.from, -HABIT_DAYS)),
            lte(S.businessDate, yesterday),
          ),
        ),
    () => enteredClosuresUnchecked(ctx, [establishmentId], { from: period.from, to }, dbx),
  ]);
  return emptyOpenDays(
    sold.map((r) => String(r.day)),
    { from: period.from, to },
    new Set(closed.map((r) => r.date)),
  ).length;
}

export async function theoreticalGap(ctx: AccessContext, openingId: string, closingId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  // Mêmes préconditions et contrôles que la consommation réelle (inventaires validés, même établissement, A < B, périmètre).
  const cons = await consumptionBetween(ctx, openingId, closingId, dbx);
  const a = cons.opening,
    b = cons.closing;
  const est = a.inv.establishmentId;
  await requireEstablishment(ctx, est, dbx);
  const from = addDays(a.inv.countDate, 1),
    to = b.inv.countDate;
  const period: Period = { from, to };
  const periodDays = daysBetween(a.inv.countDate, b.inv.countDate);
  const [moves, theo, method, emptyDays] = await allFor(dbx, [
    () => stockMovementsUnchecked(ctx, est, a.inv.countDate, b.inv.countDate, dbx),
    () => computeTheoreticalUnchecked(ctx, [est], from, to, dbx),
    () => getValuationMethod(ctx, dbx),
    () => daysWithoutSales(ctx, est, period, dbx),
  ]);
  const t = theo.theoretical;
  const aLines = new Map(a.lines.map((l) => [l.line.itemId, l])),
    bLines = new Map(b.lines.map((l) => [l.line.itemId, l]));
  const ids = new Set<string>([
    ...aLines.keys(),
    ...bLines.keys(),
    ...moves.purchased.keys(),
    ...moves.lost.keys(),
    ...moves.transferIn.keys(),
    ...moves.transferOut.keys(),
    ...(t.byItem?.keys() ?? []),
  ]);
  const items = ids.size
    ? await dbx
        .select({
          id: schema.purchaseItems.id,
          name: schema.purchaseItems.name,
          unit: schema.purchaseItems.unit,
          category: schema.purchaseItems.category,
          convertedAt: schema.purchaseItems.unitConvertedAt,
        })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), anyUuid(schema.purchaseItems.id, [...ids])),
        )
    : [];
  const missingCost = items.filter((i) => !bLines.get(i.id)?.line.unitCost).map((i) => i.id);
  const [lots, prices] = missingCost.length
    ? await allFor(dbx, [
        async () =>
          method === "dernier_prix"
            ? new Map()
            : stockLotsUnchecked(ctx, est, a.inv.countDate, b.inv.countDate, missingCost, dbx),
        () => lastPricesUnchecked(ctx, [est], b.inv.countDate, missingCost, dbx),
      ])
    : [new Map(), new Map()];

  const coverage = await coverageFigure(ctx, theo, period, {}, dbx);
  // Unité convertie entre les deux inventaires (fûts puis litres) : les deux comptages ne se comparent pas (C03-077).
  const countedOn = (i: { validatedAt: Date | null; createdAt: Date }) => i.validatedAt ?? i.createdAt;
  const rows: GapRow[] = items
    .map(({ convertedAt, ...item }) => {
      const unitChanged = !!convertedAt && countedOn(a.inv) < convertedAt && countedOn(b.inv) >= convertedAt;
      const oldUnit = !!convertedAt && countedOn(b.inv) < convertedAt;
      const al = aLines.get(item.id),
        bl = bLines.get(item.id);
      const opening = al ? new D(al.line.quantity) : new D(0),
        closing = bl ? new D(bl.line.quantity) : new D(0);
      // Entrées nettes = achats + transferts reçus − transferts envoyés (FIN-STOCK-008) : un transfert n'est pas une consommation.
      const transfers = (moves.transferIn.get(item.id) ?? new D(0)).minus(moves.transferOut.get(item.id) ?? new D(0));
      const purchased = (moves.purchased.get(item.id) ?? new D(0)).plus(transfers),
        lost = moves.lost.get(item.id) ?? new D(0);
      const covered = t.coveredItems.has(item.id) && !oldUnit;
      const theoretical = t.byItem === null ? null : covered ? (t.byItem.get(item.id) ?? new D(0)) : new D(0);
      const warnings: string[] = [];
      if (unitChanged) warnings.push("Unité changée entre les deux inventaires : produit exclu des totaux.");
      if (!al) warnings.push(`Non compté le ${day(a.inv.countDate)}, compté comme 0.`);
      if (!bl)
        warnings.push(
          al
            ? `Non compté le ${day(b.inv.countDate)} : stock final inconnu, produit exclu des totaux.`
            : `Non compté le ${day(b.inv.countDate)}, compté comme 0.`,
        );
      if (oldUnit)
        warnings.push(
          `Compté avant son passage en « ${item.unit} » : quantités dans l'ancienne unité, écart avec les fiches non calculé.`,
        );
      else if (!covered)
        warnings.push("Non couvert par les fiches : consommation attendue inconnue, écart non calculé.");
      if (
        covered &&
        [...(moves.lossReasons.get(item.id) ?? [])].some((r) => (COMP_LOSS_REASONS as readonly string[]).includes(r))
      )
        warnings.push(
          "Pertes « offert » ou « repas du personnel » sur ce produit : déduites deux fois si aussi en caisse (K-119).",
        );
      let unitCost: D | null = bl?.line.unitCost ? new D(bl.line.unitCost) : null;
      if (!unitCost) {
        const draft = consumptionGap({ opening, purchased, closing, lost, theoretical, unitCost: null });
        const q = (draft.unexplained ?? draft.actual).abs();
        unitCost = valueStock(method, q.isZero() ? "1" : q, {
          baseline: al ? { quantity: al.line.quantity, unitCost: al.line.unitCost } : null,
          lots: lots.get(item.id) ?? [],
          lastPrice: prices.get(item.id)?.price ?? null,
        }).unitCost;
      }
      const g = consumptionGap({ opening, purchased, closing, lost, theoretical, unitCost });
      if (unitCost === null) warnings.push("Coût unitaire inconnu : écart non valorisé.");
      const turn = turnover(g.actual, opening, closing, periodDays);
      const reliability: Reliability = !al || !bl ? "low" : theoretical === null ? "none" : coverage.reliability;
      return {
        item,
        opening,
        purchased,
        closing,
        lost,
        transfers,
        actual: g.actual,
        theoretical: g.theoretical,
        unexplained: g.unexplained,
        covered,
        unitCost,
        values: g.values,
        rotation: turn.rotation,
        daysOfStock: turn.daysOfStock,
        reliability,
        warnings,
        uncountedAtClose: unitChanged || (!!al && !bl),
        countedAtOpen: !!al,
        countedAtClose: !!bl,
        openingOldUnit: unitChanged || oldUnit,
        closingOldUnit: oldUnit,
      };
    })
    .sort(
      (x, y) =>
        // Stock final inconnu : à la fin, son « écart » est tout son stock de départ et passait devant les vrais (C03-295).
        Number(x.uncountedAtClose) - Number(y.uncountedAtClose) ||
        (y.values.unexplained?.amount.abs() ?? new D(-1)).comparedTo(x.values.unexplained?.amount.abs() ?? new D(-1)) ||
        x.item.name.localeCompare(y.item.name, "fr"),
    );

  const sum = (pick: (r: GapRow) => Money | null, filter: (r: GapRow) => boolean = () => true) => {
    const xs = rows.filter((r) => !r.uncountedAtClose && filter(r)).map(pick);
    const valued = xs.filter((x): x is Money => x !== null);
    // Aucune ligne, ou aucune ligne valorisée : « Donnée manquante », jamais 0 (CLAUDE.md).
    return {
      total: valued.length ? Money.sum(valued).round() : null,
      unvalued: xs.length - valued.length,
      n: xs.length,
    };
  };
  const isDemo = await orgIsDemo(ctx, dbx);
  const staffMeals = await staffMealsNote(ctx, est, period, dbx);
  const rel = weakest([coverage.reliability, ...rows.map((r) => r.reliability)]);
  const label = valuationLabel(method);
  const sources = [
    "Inventaires validés (quantités et coûts figés)",
    "Factures d'achat et réceptions",
    "Pertes déclarées",
    "Ventes × fiches techniques",
  ];
  const uncounted = rows.filter((r) => r.uncountedAtClose).length;
  // Plus de la moitié des produits du début non recomptés : l'inventaire de fin est partiel, aucun total n'est fiable.
  const closingIncomplete = isClosingIncomplete(uncounted, aLines.size);
  const countWarnings = [...uncountedCloseWarning(uncounted, b.inv.countDate), ...uncountedPurchaseWarnings(rows)];
  const unvaluedWarn = (u: number) => [
    ...countWarnings,
    ...(u ? [`${pluriel(u, "ligne sans coût connu exclue", "lignes sans coût connu exclues")} du total.`] : []),
  ];
  const actualT = sum((r) => r.values.actual),
    lostT = sum((r) => r.values.lost);
  const theoT = sum(
      (r) => r.values.theoretical,
      (r) => r.covered,
    ),
    unexT = sum(
      (r) => r.values.unexplained,
      (r) => r.covered,
    );
  const noSales = t.byItem === null;
  // Ventes présentes mais aucune associée à une fiche (ni déclarée hors stock) : rien n'est mesuré, l'écart n'est pas 0.
  const noCoverage = !noSales && t.coverage.coveredHt.isZero();
  const theoMissing = noSales || noCoverage || theoT.total === null,
    unexMissing = noSales || noCoverage || unexT.total === null;
  const noCovWarn =
    noCoverage || !theoT.n
      ? [
          "Aucune vente de la période associée à une fiche : associer les produits vendus à leurs fiches (Menus > Ventes ↔ fiches).",
        ]
      : [];
  // Au moins un cinquième des jours sans ventes reçues : l'écart ne dit plus rien de la cuisine, ni alerte ni « moins bon ».
  const salesIncomplete = !unexMissing && emptyDays * 5 >= periodDays;
  const gapRel: Reliability = !noSales && emptyDays ? weakest([rel, "low"]) : rel;
  const emptyWarn =
    !noSales && emptyDays
      ? [
          `Aucune vente reçue sur ${pluriel(emptyDays, "jour d'ouverture habituel", "jours d'ouverture habituels")} : si le restaurant était ouvert, l'écart est surestimé.`,
        ]
      : [];
  const figures = {
    actual: eurFigure(
      "gap.actual",
      "Consommation réelle valorisée",
      closingIncomplete ? null : actualT.total,
      period,
      `Σ (stock initial + entrées − stock final) × coût unitaire (${label}, figé à l'inventaire final)`,
      sources,
      rel,
      isDemo,
      unvaluedWarn(actualT.unvalued),
    ),
    theoretical: eurFigure(
      "gap.theoretical",
      "Consommation théorique valorisée",
      theoMissing || closingIncomplete ? null : theoT.total,
      period,
      "Σ ventes × fiches (produits couverts) × coût unitaire",
      sources,
      gapRel,
      isDemo,
      [...emptyWarn, THEORETICAL_MENTION, ...(noSales ? [] : noCovWarn), ...unvaluedWarn(theoT.unvalued)],
    ),
    lost: eurFigure(
      "gap.lost",
      "Pertes déclarées valorisées",
      closingIncomplete ? null : lostT.total,
      period,
      "Σ pertes non annulées × coût unitaire",
      sources,
      rel,
      isDemo,
      unvaluedWarn(lostT.unvalued),
    ),
    unexplained: eurFigure(
      "gap.unexplained",
      "Écart inexpliqué",
      unexMissing || closingIncomplete ? null : unexT.total,
      period,
      "Σ (réel − pertes − théorique) × coût unitaire, produits couverts par les fiches",
      sources,
      gapRel,
      isDemo,
      [
        ...emptyWarn,
        ...(noSales ? ["Aucune vente importée sur la période."] : noCovWarn),
        "Positif = plus consommé qu'attendu (portions, gaspillage non déclaré, vol, ventes non importées).",
        ...staffMeals,
        ...unvaluedWarn(unexT.unvalued),
      ],
    ),
    coverage,
  };
  const valueTurn = turnover(
    cons.total.consumption.amount,
    a.inv.totalValue ?? "0",
    b.inv.totalValue ?? "0",
    periodDays,
  );
  // Inventaire de fin partiel : la consommation est surestimée comme les autres totaux, la rotation aussi (C03-296).
  const rotation = closingIncomplete ? null : valueTurn.rotation;
  const rotationFigure: Figure = {
    key: "gap.rotation",
    label: "Rotation du stock (en valeur)",
    value: rotation?.toFixed(2) ?? null,
    unit: "count",
    status: rotation === null ? "missing" : "estimated",
    reliability: rotation === null ? "none" : "medium",
    formula:
      "Consommation réelle valorisée (par catégorie) ÷ ((valeur inventaire initial + valeur inventaire final) ÷ 2)",
    sources: ["Inventaires validés", "Factures d'achat"],
    period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: closingIncomplete
      ? countWarnings
      : valueTurn.daysOfStock
        ? [`Soit ${valueTurn.daysOfStock.toString().replace(".", ",")} jours de stock sur ${periodDays} jours.`]
        : ["Stock moyen nul ou consommation négative : rotation non calculable."],
    isDemo,
  };
  return {
    opening: a.inv,
    closing: b.inv,
    establishmentName: a.establishmentName,
    method,
    period,
    periodDays,
    rows,
    figures,
    closingIncomplete,
    /** Trop de jours sans ventes reçues pour juger l'écart (C19-127). */
    salesIncomplete,
    uncountedAtClose: uncounted,
    countWarnings,
    rotation: { ...valueTurn, figure: rotationFigure },
    theoretical: t,
  };
}

/* ───────────── Rotation et surstock (FIN-STOCK-007) ───────────── */

export async function getRotationSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return rotationSettingsUnchecked(ctx, establishmentId, dbx);
}

async function rotationSettingsUnchecked(ctx: AccessContext, establishmentId: string, dbx: DB) {
  const R = schema.stockRotationSettings;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.establishmentId, establishmentId)));
  return {
    overstockDays: r?.overstockDays ?? null,
    lookbackDays: r?.lookbackDays ?? DEFAULT_LOOKBACK_DAYS,
    updatedAt: r?.updatedAt ?? null,
    levelBasis: (r?.levelBasis === "theorique" ? "theorique" : "compte") as "compte" | "theorique",
    expiryAlertDays: r?.expiryAlertDays ?? DEFAULT_EXPIRY_ALERT_DAYS,
  };
}

const intIn = (raw: string | null | undefined, lo: number, hi: number, what: string): number | null => {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (!/^\d{1,3}$/.test(v)) throw new TheoreticalStockError(`${what} : nombre entier de jours attendu.`);
  const n = Number.parseInt(v, 10);
  if (n < lo || n > hi) throw new TheoreticalStockError(`${what} : entre ${lo} et ${hi} jours.`);
  return n;
};

/** Réglages de rotation d'un établissement : seuil de surstock (vide = aucune alerte) et fenêtre de consommation (7 à 365 jours). */
export async function saveRotationSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: { overstockDays?: string | null; lookbackDays?: string | null },
  dbx: DB = defaultDb,
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const saisie = {
    overstockDays: intIn(input.overstockDays, 1, 365, "Trop de stock au-delà de"),
    lookbackDays: intIn(input.lookbackDays, 7, 365, "Consommation calculée sur") ?? DEFAULT_LOOKBACK_DAYS,
  };
  const R = schema.stockRotationSettings;
  return dbx.transaction(async (tx) => {
    // Une personne à la fois : la case non touchée garde ce qu'une autre vient d'enregistrer (C07-089).
    await unSeulGeste(tx, `rotation:${establishmentId}`);
    const before = await rotationSettingsUnchecked(ctx, establishmentId, tx);
    const { overstockDays, lookbackDays } = garder(saisie, before, inchanges);
    await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        overstockDays,
        lookbackDays,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [R.establishmentId],
        set: { overstockDays, lookbackDays, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.rotation_settings_saved",
      entityType: "establishment",
      entityId: establishmentId,
      before: { overstockDays: before.overstockDays, lookbackDays: before.lookbackDays },
      after: { overstockDays, lookbackDays },
    });
    return { overstockDays, lookbackDays };
  });
}

/** Préavis par défaut de l'alerte de péremption (jours avant la date limite) : préférence modifiable, pas une règle sanitaire. */
export const DEFAULT_EXPIRY_ALERT_DAYS = 2;

/**
 * Préférences de stock d'un établissement : base des états et des quantités à commander (K-118, « compte » par défaut)
 * et préavis de l'alerte de péremption (0 à 30 jours). Champ absent = inchangé.
 */
export async function saveStockPreferences(
  ctx: AccessContext,
  establishmentId: string,
  input: { levelBasis?: string | null; expiryAlertDays?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const before = await rotationSettingsUnchecked(ctx, establishmentId, dbx);
  let levelBasis = before.levelBasis,
    expiryAlertDays = before.expiryAlertDays;
  if (input.levelBasis !== undefined && input.levelBasis !== null) {
    if (input.levelBasis !== "compte" && input.levelBasis !== "theorique")
      throw new TheoreticalStockError("Base du stock : « compté » ou « théorique ».");
    levelBasis = input.levelBasis;
  }
  if (input.expiryAlertDays !== undefined && input.expiryAlertDays !== null) {
    const v = input.expiryAlertDays.trim();
    if (!/^\d{1,2}$/.test(v) || Number.parseInt(v, 10) > 30)
      throw new TheoreticalStockError("Préavis de péremption : nombre entier de jours entre 0 et 30.");
    expiryAlertDays = Number.parseInt(v, 10);
  }
  const R = schema.stockRotationSettings;
  await dbx.transaction(async (tx) => {
    await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        overstockDays: before.overstockDays,
        lookbackDays: before.lookbackDays,
        levelBasis,
        expiryAlertDays,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [R.establishmentId],
        set: { levelBasis, expiryAlertDays, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.preferences_saved",
      entityType: "establishment",
      entityId: establishmentId,
      before: { levelBasis: before.levelBasis, expiryAlertDays: before.expiryAlertDays },
      after: { levelBasis, expiryAlertDays },
    });
  });
  return { levelBasis, expiryAlertDays };
}

/** Vrai si un seuil de surstock existe pour l'établissement ou l'un de ses produits (sinon, pas de calcul de rotation pour les alertes). */
export async function hasOverstockThreshold(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await dbx.execute<{ n: number }>(sql`select
    (select count(*) from stock_rotation_settings where organization_id = ${ctx.organizationId} and establishment_id = ${establishmentId} and overstock_days is not null) +
    (select count(*) from item_stock_settings where organization_id = ${ctx.organizationId} and establishment_id = ${establishmentId} and overstock_days is not null) as n`);
  return Number(r.rows[0]?.n ?? 0) > 0;
}

export type RotationState = "ok" | "surstock" | "dormant" | "non_couvert" | "missing";
export interface RotationRow {
  row: StockRow;
  /** Stock retenu : théorique s'il est connu, sinon compté. */
  stock: D | null;
  stockSource: "theorique" | "compte" | null;
  consumed: D | null;
  daily: D | null;
  days: D | null;
  threshold: number | null;
  state: RotationState;
}

/**
 * Jours de couverture au rythme des ventes × fiches sur les L derniers jours (FIN-STOCK-007), par produit, et état
 * (surstock au-delà du seuil réglé, stock dormant, non couvert). `alertable` = couverture des ventes d'au moins 80 %.
 */
export async function stockRotation(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string = today(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const settings = await rotationSettingsUnchecked(ctx, establishmentId, dbx);
  const S = schema.salesEntries;
  const [span] = await dbx
    .select({ first: min(S.businessDate), last: max(S.businessDate) })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.formatVersion, 2),
        lte(S.businessDate, asOf),
      ),
    );
  const firstV2 = span?.first ?? null,
    lastV2 = span?.last ?? null;
  // La fenêtre se termine au dernier jour de ventes v2 importé : des jours non importés ne valent pas « zéro vente » (CLAUDE.md).
  const to = lastV2 && lastV2 < asOf ? lastV2 : asOf;
  let from = addDays(to, -(settings.lookbackDays - 1));
  const warnings: string[] = [];
  const staleDays = lastV2 ? daysBetween(lastV2, asOf) : null;
  if (!firstV2)
    warnings.push(
      "Aucune vente détaillée par produit n'est importée : la consommation théorique reste « Donnée manquante ».",
    );
  else {
    if (firstV2 > from) from = firstV2;
    if (staleDays) warnings.push(`Dernières ventes importées le ${day(lastV2!)} : fenêtre arrêtée à cette date.`);
    if (daysBetween(from, to) + 1 < settings.lookbackDays)
      warnings.push(
        `Consommation calculée sur les ventes importées seulement : ${daysBetween(from, to) + 1} jours au lieu de ${settings.lookbackDays}.`,
      );
  }
  const stale = staleDays !== null && staleDays > SALES_STALE_DAYS;
  if (stale)
    warnings.push(
      `Aucune vente importée depuis ${staleDays} jours : stock théorique surestimé, aucune alerte de surstock n'est émise.`,
    );
  const days = daysBetween(from, to) + 1;
  const [levels, theo] = await Promise.all([
    stockLevels(ctx, establishmentId, { asOf, theoretical: true }, dbx),
    computeTheoreticalUnchecked(ctx, [establishmentId], from, to, dbx),
  ]);
  const period: Period = { from, to };
  const coverage = await coverageFigure(ctx, theo, period, { warnings }, dbx);
  const alertable = !stale && (coverage.reliability === "high" || coverage.reliability === "medium");
  const t = theo.theoretical;
  const rows: RotationRow[] = levels.map((row) => {
    const covered = t.coveredItems.has(row.item.id);
    const stock = row.theoretical?.quantity ?? row.quantity;
    const stockSource = row.theoretical?.quantity ? ("theorique" as const) : row.quantity ? ("compte" as const) : null;
    const consumed = !firstV2 || t.byItem === null || !covered ? null : (t.byItem.get(row.item.id) ?? new D(0));
    const cover = daysOfCover(stock, consumed, days);
    const threshold = row.overstockDays ?? settings.overstockDays;
    const state: RotationState = !covered
      ? "non_couvert"
      : cover.state === "missing"
        ? "missing"
        : cover.state === "dormant"
          ? "dormant"
          : threshold !== null && cover.days !== null && cover.days.gt(threshold)
            ? "surstock"
            : "ok";
    return { row, stock, stockSource, consumed, daily: cover.daily, days: cover.days, threshold, state };
  });
  return {
    settings,
    period,
    days,
    rows,
    coverage,
    alertable,
    /** Au moins une vente détaillée par produit : sans elle, la couverture à 0 % ne dit rien des fiches (tour 121). */
    detailedSales: firstV2 !== null,
    stale,
    lastSale: lastV2,
    warnings,
    mention: THEORETICAL_MENTION,
  };
}

/**
 * Restaurant montré quand personne n'en a choisi : le premier qui a deux inventaires validés, sinon le premier qui en a un, sinon
 * le premier de la liste (C03-306). La même règle pour toutes les pages du stock : avec « deux » ici et « un » là, elles
 * s'ouvraient encore sur deux restaurants (C03-321).
 */
export async function comparableEstablishment(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<string | undefined> {
  assertPermission(ctx, "stock.view");
  if (establishmentIds.length < 2) return establishmentIds[0];
  const I = schema.inventories;
  const rows = await dbx
    .select({ id: I.establishmentId, n: sql<number>`count(distinct ${I.countDate})::int` })
    .from(I)
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        inArray(I.establishmentId, [...establishmentIds]),
        eq(I.status, "validated"),
      ),
    )
    .groupBy(I.establishmentId);
  const count = new Map(rows.map((r) => [r.id, r.n]));
  const withAtLeast = (n: number) => establishmentIds.find((id) => (count.get(id) ?? 0) >= n);
  return withAtLeast(2) ?? withAtLeast(1) ?? establishmentIds[0];
}

/** Inventaires validés d'un établissement (sélecteurs de la page des écarts), du plus récent au plus ancien. */
export async function validatedInventories(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const I = schema.inventories;
  return dbx
    .select({ id: I.id, countDate: I.countDate, label: I.label, totalValue: I.totalValue })
    .from(I)
    .where(
      and(eq(I.organizationId, ctx.organizationId), eq(I.establishmentId, establishmentId), eq(I.status, "validated")),
    )
    .orderBy(sql`${I.countDate} desc`);
}
