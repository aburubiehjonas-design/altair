/**
 * Stock théorique, écart théorique / réel et rotation (v0.84, FIN-STOCK-005 à 007, ADR-089).
 * Calculé à la lecture, chiffre séparé : ne remplace jamais le stock compté ; l'état et les quantités à commander ne basculent
 * sur le théorique que si l'établissement l'a choisi (K-118, réglage « Base du stock », défaut : compté).
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, isNull, lte, max, min, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, addDays, daysOfCover, formatEUR, type Period } from "@/lib/finance";
import { allFor } from "@/lib/db/concurrency";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { garder } from "@/lib/web/saisie-fusion";
import { requireEstablishment } from "@/lib/services/core/scope";
import { stockLevels, type StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { stockMovementsUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import {
  computeTheoreticalUnchecked,
  coverageFigure,
  THEORETICAL_MENTION,
} from "@/lib/services/purchasing/sales-recipes";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { DomainError } from "@/lib/errors";
import { emptyOpenDays } from "@/lib/home/late-sales";
import { day, daysBetween } from "@/lib/services/purchasing/ecart-stock-commun";
import { gapFigures } from "@/lib/services/purchasing/ecart-stock-chiffres";
import { gapRows } from "@/lib/services/purchasing/ecart-stock-lignes";

export class TheoreticalStockError extends DomainError {}

/** Fenêtre par défaut de la consommation moyenne journalière (paramètre de méthode, FIN-STOCK-007). */
export const DEFAULT_LOOKBACK_DAYS = 28;
/** Au-delà de ce nombre de jours sans vente v2 importée avant la date de calcul, aucune alerte de surstock (stock théorique surestimé). */
export const SALES_STALE_DAYS = 7;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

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
    () => enteredClosuresUnchecked(ctx, [establishmentId], { from: period.from, to }, dbx, true),
  ]);
  return emptyOpenDays(
    sold.map((r) => String(r.day)),
    { from: period.from, to },
    new Set(closed.map((r) => r.date)),
  ).length;
}

/**
 * Écart théorique / réel entre deux inventaires validés du même établissement, par produit, valorisé au coût unitaire figé
 * de l'inventaire final (méthode de l'organisation). Totaux en Figures EUR « estimées ».
 */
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
  const coverage = await coverageFigure(ctx, theo, period, {}, dbx);
  const rows = await gapRows(ctx, { cons, moves, theo, method, coverage, periodDays }, dbx);
  const isDemo = await orgIsDemo(ctx, dbx);
  const staffMeals = await staffMealsNote(ctx, est, period, dbx);
  return {
    opening: a.inv,
    closing: b.inv,
    /** Lignes des deux inventaires, déjà lues : le ratio matière les relisait pour ses totaux par zone (C10-142). */
    countedLines: { opening: a.lines, closing: b.lines },
    establishmentName: a.establishmentName,
    method,
    period,
    periodDays,
    rows,
    ...gapFigures({ rows, cons, theo, method, coverage, period, periodDays, emptyDays, isDemo, staffMeals }),
    theoretical: theo.theoretical,
  };
}

/* ───────────── Rotation et surstock (FIN-STOCK-007) ───────────── */

export async function getRotationSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return rotationSettingsUnchecked(ctx, establishmentId, dbx);
}

export async function rotationSettingsUnchecked(ctx: AccessContext, establishmentId: string, dbx: DB) {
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
  const { levelBasis, expiryAlertDays } = input;
  if (levelBasis != null && levelBasis !== "compte" && levelBasis !== "theorique")
    throw new TheoreticalStockError("Base du stock : « compté » ou « théorique ».");
  const notice = expiryAlertDays?.trim();
  if (notice !== undefined && (!/^\d{1,2}$/.test(notice) || Number.parseInt(notice, 10) > 30))
    throw new TheoreticalStockError("Préavis de péremption : nombre entier de jours entre 0 et 30.");
  const R = schema.stockRotationSettings;
  return dbx.transaction(async (tx) => {
    // Une personne à la fois, et la valeur du moment : la base choisie par l'une revenait en arrière quand une autre
    // changeait le préavis en même temps (C12-196). Même verrou que les réglages de rotation, écrits sur la même ligne.
    await unSeulGeste(tx, `rotation:${establishmentId}`);
    const before = await rotationSettingsUnchecked(ctx, establishmentId, tx);
    const after = {
      levelBasis: levelBasis ?? before.levelBasis,
      expiryAlertDays: notice === undefined ? before.expiryAlertDays : Number.parseInt(notice, 10),
    };
    await tx
      .insert(R)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        overstockDays: before.overstockDays,
        lookbackDays: before.lookbackDays,
        ...after,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [R.establishmentId],
        set: { ...after, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.preferences_saved",
      entityType: "establishment",
      entityId: establishmentId,
      before: { levelBasis: before.levelBasis, expiryAlertDays: before.expiryAlertDays },
      after,
    });
    return after;
  });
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
        `Consommation calculée sur les ventes importées seulement : ${pluriel(daysBetween(from, to) + 1, "jour")} au lieu de ${settings.lookbackDays}.`,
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
