import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { CalculsGardes, MemesEntrees } from "@/lib/cache/memes-entrees";
import { parAffichage } from "@/lib/cache/par-affichage";
import { setImmediate as auTourSuivant } from "node:timers/promises";
import { findDuplicates } from "@/lib/pennylane/duplicates";
import { allFor } from "@/lib/db/concurrency";
import { cache } from "react";
import { accord, pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, lte, max, sql } from "drizzle-orm";
import {
  isCategoryTarget,
  pennylaneChargeLines,
  replacedByPennylane,
  type AltairPurchaseDoc,
  type CategoryTarget,
  type MatchDecision,
  type PennylaneInvoiceInput,
  type PennylaneSkipped,
} from "@/lib/pennylane/categories";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { assertPermission, canSeePayByPerson, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  booksPayrollCharges,
  type BooksPayrollInput,
  type BooksPayrollMonth,
  Money,
  addDays,
  prorataFactor,
  computeOperatingResult,
  computePayrollEstimate,
  computeSalesMetrics,
  ticketFiguresFromTotals,
  costOfGoodsInputs,
  dedupPurchaseWindow,
  detectDoubleCounting,
  isPayrollCharge,
  valuationLabel,
  type CogsPurchaseInput,
  type DataStatus,
  type Figure,
  type OperatingResult,
  type InventorySnapshot,
  type Period,
  type SaleInput,
  BOOKS_BATCH,
  type SalesMetrics,
} from "@/lib/finance";
import { expenseInputsForDedup, purchaseDocHeaders, queryPurchaseLines } from "@/lib/services/finance/expenses";
import { listSalePayments, listSales, listSalesTotals } from "@/lib/services/finance/sales";
import { familyRulesForMetrics, servicePeriodsForMetrics } from "@/lib/services/finance/sales-settings";
import { getOrganization } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { transferValuesByCategoryUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import {
  deliveriesWithoutInvoiceUnchecked,
  uninvoicedWarning,
  type UninvoicedDelivery,
} from "@/lib/services/purchasing/uninvoiced-deliveries";
import { AUCUN_SALAIRE, payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { passeSuffisant } from "@/lib/services/team/payroll-cost-morceaux";
import { estimateFees, type FeeRule, type FeeSale, type RealCharge } from "@/lib/finance/fee-estimates";
import { feeRulesUnchecked, paymentsOfRules, platformPaidSales } from "@/lib/services/purchasing/fee-rules";
import { depreciationExpenses } from "@/lib/finance/depreciation";
import { closedDaysPeriod } from "@/lib/web/scope";

async function purchaseLines(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
): Promise<readonly CogsPurchaseInput[]> {
  assertPermission(ctx, "finance.view");
  return queryPurchaseLines(ctx, establishmentIds, period, dbx, { withDeliveries: true });
}

/**
 * Inventaires validés utiles à la fenêtre, par établissement : le dernier compté au plus tard la veille du début,
 * ceux de la fenêtre, et le premier compté le dernier jour ou après. Valeurs figées à la validation, sommées par catégorie.
 * Droit « finance.view » (et non « stock.view ») : la page Résultat ne dépend pas du droit Stocks.
 */
export async function validatedInventorySnapshots(
  ctx: AccessContext,
  establishmentIds: string[],
  around: Period,
  dbx: DB = defaultDb,
): Promise<InventorySnapshot[]> {
  assertPermission(ctx, "finance.view");
  if (!establishmentIds.length) return [];
  const inv = schema.inventories;
  const all = await parAffichage(dbx, ["inventaires", ctx.organizationId, ...establishmentIds], async () =>
    dbx
      .select({ id: inv.id, establishmentId: inv.establishmentId, countDate: inv.countDate })
      .from(inv)
      .where(
        and(
          eq(inv.organizationId, ctx.organizationId),
          inArray(inv.establishmentId, establishmentIds),
          eq(inv.status, "validated"),
        ),
      ),
  );
  const eve = addDays(around.from, -1);
  const picked = establishmentIds.flatMap((est) => {
    const mine = all.filter((x) => x.establishmentId === est).sort((a, b) => (a.countDate < b.countDate ? -1 : 1));
    const before = mine.filter((x) => x.countDate <= eve).pop();
    const after = mine.find((x) => x.countDate >= around.to);
    const inside = mine.filter((x) => x.countDate > eve && x.countDate < around.to);
    return [...(before ? [before] : []), ...inside, ...(after && after !== before ? [after] : [])];
  });
  if (!picked.length) return [];
  const ids = picked.map((p) => p.id);
  const read = () => inventorySums(ctx.organizationId, ids, dbx);
  const sums =
    dbx === defaultDb
      ? await INVENTORY_SUMS.lire(
          [ctx.organizationId, ...ids].join("|"),
          () =>
            // Les lignes d'un inventaire validé ne changent plus (altair_inventory_frozen) : son statut et le poste des produits suffisent.
            empreinteDe(dbx, [
              { table: inv, where: and(eq(inv.organizationId, ctx.organizationId), anyUuid(inv.id, ids)) },
              { table: schema.purchaseItems, where: eq(schema.purchaseItems.organizationId, ctx.organizationId) },
            ]),
          read,
        )
      : await read();
  return picked.map((p) => ({
    id: p.id,
    establishmentId: p.establishmentId,
    countDate: p.countDate,
    byCategory: Object.fromEntries(
      sums.filter((x) => x.inventoryId === p.id).map((x) => [x.category, Money.of(x.value).toStorage()]),
    ),
  }));
}

/** Valeur des inventaires validés par poste, additionnée une fois (C10-100). */
const INVENTORY_SUMS = new LectureGardee<Awaited<ReturnType<typeof inventorySums>>>((v) => v.length);
async function inventorySums(org: string, ids: string[], dbx: DB) {
  const l = schema.inventoryLines,
    it = schema.purchaseItems;
  return dbx
    .select({
      inventoryId: l.inventoryId,
      category: it.category,
      value: sql<string>`coalesce(sum(${l.value}), 0)::text`,
    })
    .from(l)
    .innerJoin(it, eq(it.id, l.itemId))
    .where(and(eq(l.organizationId, org), inArray(l.inventoryId, ids)))
    .groupBy(l.inventoryId, it.category);
}

export async function lastSalesImport(ctx: AccessContext, establishmentIds: string[], dbx: DB): Promise<string | null> {
  return parAffichage(dbx, ["dernier import", ctx.organizationId, ...establishmentIds], () =>
    lastSalesImportUncached(ctx, establishmentIds, dbx),
  );
}
async function lastSalesImportUncached(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const [last] = establishmentIds.length
    ? await dbx
        .select({ at: max(schema.salesImportBatches.createdAt) })
        .from(schema.salesImportBatches)
        .where(
          and(
            eq(schema.salesImportBatches.organizationId, ctx.organizationId),
            inArray(schema.salesImportBatches.establishmentId, establishmentIds),
          ),
        )
    : [];
  return last?.at ? new Date(last.at).toISOString() : null;
}

/**
 * Période d'une alerte de ratio (masse salariale ou achats ÷ CA), C19-122 : jours clos (`closedDaysPeriod`, comme l'accueil)
 * et jamais au-delà du dernier jour vendu. Les salaires d'une journée en cours, ou de jours dont les ventes ne sont pas
 * encore importées, face à un CA absent donnaient une alerte fausse. Null : aucune vente connue sur la période.
 * Interne : l'appelant a vérifié « finance.view » ; l'établissement est contrôlé par `getOperatingResult` ensuite.
 */
export async function ratioAlertPeriod(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<Period | null> {
  assertPermission(ctx, "finance.view");
  const p = closedDaysPeriod(today);
  const s = schema.salesEntries;
  const [last] = await dbx
    .select({ day: max(s.businessDate) })
    .from(s)
    .where(
      and(
        eq(s.organizationId, ctx.organizationId),
        eq(s.establishmentId, establishmentId),
        gte(s.businessDate, p.from),
        lte(s.businessDate, p.to),
      ),
    );
  return last?.day ? { from: p.from, to: last.day } : null;
}

/**
 * Résultat opérationnel estimé (FINANCIAL_RULES §7, §7 bis) : coût des marchandises par variation de stock quand deux
 * inventaires validés encadrent les jours comptés (FIN-RESULT-001), sinon achats à la date de facture ; charges suspectes de
 * double comptage exclues sans suppression (FIN-RESULT-002) ; marge brute (FIN-MARGIN-001) ; masse salariale chargée estimée
 * depuis le planning publié, la pointeuse et les contrats, sans double comptage avec les charges « salaires » saisies
 * (FIN-PAYROLL-001 à 003). Le détail par salarié n'est rendu qu'à ceux qui voient l'équipe et lisent la paie.
 */
export async function getOperatingResult(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  /** `sansSalaires` : l'appelant ne lit ni les salaires ni le résultat (ventes, couverts, autres charges) ; année d'horaires non relue. */
  opts: { withBooks?: boolean; sansSalaires?: boolean } = {},
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const loaded = await loadOperatingInputs(ctx, establishmentIds, period, dbx, { sansSalaires: opts.sansSalaires });
  // Comparaison avec le comptable : l'estimation ALTAIR ne reprend ni son CA ni ses salaires (C19-079), sinon elle se
  // comparerait à lui-même et afficherait un écart nul.
  const inputs =
    opts.withBooks === false
      ? { ...loaded, books: [], booksPayroll: undefined, booksPayrollShared: undefined }
      : loaded;
  // Lectures finies ensemble : sans cette pause, chaque gros calcul s'enchaîne et le serveur ne répond à personne (C12-115).
  await auTourSuivant();
  await readyInputs(inputs, establishmentIds);
  return operatingResultKept(inputs, period, establishmentIds, canSeePayByPerson(ctx));
}

/** Le même résultat sans salaires, commissions ni livraisons sans facture : achats et ventes n'en dépendent pas. */
export const inputsForGoods = (inputs: OperatingInputs): OperatingInputs => ({
  ...inputs,
  payrollInputs: AUCUN_SALAIRE,
  feeRules: [],
  deliveries: [],
});

/** Ce que les achats et les ventes suffisent à dire d'une période. */
export type GoodsResult = Pick<
  OperatingResult,
  "chargesByCategory" | "revenueHt" | "revenueFromBooks" | "foodCostRatio" | "beverageCostRatio" | "cogsMethod"
>;

/**
 * Chiffre d'affaires, achats nourriture et boissons, et leur part d'une période : les mêmes que `getOperatingResult`,
 * sans lire ni chiffrer les heures de l'équipe (C10-084). Pour les comparaisons « achats bien plus bas que d'habitude ».
 */
export async function goodsAndRevenue(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<GoodsResult> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const inputs = await loadOperatingInputs(ctx, establishmentIds, period, dbx, { sansSalaires: true });
  const key = JSON.stringify([establishmentIds, period.from, period.to]);
  return KEPT_GOODS.lireLong(inputs, key, () => goodsFromInputs(inputs, period, establishmentIds));
}

/** Gardé avec les données lues : la comparaison des restaurants refaisait trois calculs par restaurant (vitesse, tour 111). */
const KEPT_GOODS = new CalculsGardes<GoodsResult>(12);

async function goodsFromInputs(
  inputs: OperatingInputs,
  period: Period,
  establishmentIds: string[],
): Promise<GoodsResult> {
  await auTourSuivant();
  const utiles = inputsForGoods(inputs);
  await readyInputs(utiles, establishmentIds);
  const r = operatingResultFromInputs(utiles, period, establishmentIds, false);
  return {
    // Les autres postes seraient incomplets : jamais rendus.
    chargesByCategory: r.chargesByCategory.filter((c) => c.category === "food" || c.category === "beverage"),
    revenueHt: r.revenueHt,
    revenueFromBooks: r.revenueFromBooks,
    foodCostRatio: r.foodCostRatio,
    beverageCostRatio: r.beverageCostRatio,
    cogsMethod: r.cogsMethod,
  };
}

export type OperatingInputs = Awaited<ReturnType<typeof loadOperatingInputs>>;

/**
 * Lecture unique des données du résultat estimé pour une fenêtre (ventes, achats, inventaires, transferts, charges,
 * heures). Interne : l'appelant a vérifié « finance.view » et chaque établissement. `operatingResultFromInputs` peut
 * ensuite calculer n'importe quelle sous-période de la fenêtre sans relire la base (vue Bénéfice par jour, semaine, mois).
 */
export async function loadOperatingInputs(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  /** `sansSalaires` : l'appelant ne lit que les achats et les ventes (`monthsShortOfPurchases`), pointages non relus. */
  { sansSalaires = false }: { sansSalaires?: boolean } = {},
) {
  // Audit vitesse du 23/12/2026 : le Pré-bilan, Mon argent et le Bénéfice demandent la même année deux ou trois fois dans la
  // même page. Une seule lecture par affichage (mémoire de requête de React) ; une transaction relit toujours sa base.
  if (dbx !== defaultDb) return operatingInputsUncached(ctx, establishmentIds, period, dbx, sansSalaires);
  return operatingInputsMemo(
    ctx.organizationId,
    ctx.userId,
    establishmentIds.join(","),
    period.from,
    period.to,
    sansSalaires,
    ctx,
  );
}

const operatingInputsMemo = cache(
  async (
    org: string,
    _user: string,
    ests: string,
    from: string,
    to: string,
    sansSalaires: boolean,
    ctx: AccessContext,
  ) =>
    // Rien n'a changé depuis la dernière ouverture : même objet, donc le calcul déjà fait ressert (C10-098).
    MEMES_ENTREES.rendre(
      [org, ests, from, to, sansSalaires].join("|"),
      await operatingInputsUncached(ctx, ests ? ests.split(",") : [], { from, to }, defaultDb, sansSalaires),
    ),
);
/** Environ dix restaurants reliés à Pennylane, sur deux périodes chacun. */
const MEMES_ENTREES = new MemesEntrees<Awaited<ReturnType<typeof operatingInputsUncached>>>(16_000_000);

async function operatingInputsUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
  sansSalaires: boolean,
) {
  const [inventories, expenses, { revenue: books, payroll: booksPayroll, payrollShared }] = await allFor(dbx, [
    () => validatedInventorySnapshots(ctx, establishmentIds, period, dbx),
    () => expenseInputsForDedup(ctx, establishmentIds, period, dbx),
    () => booksOf(ctx, establishmentIds, dbx),
  ]);
  const dates = inventories.map((i) => i.countDate);
  const wide: Period = {
    from: dates.length ? [period.from, ...dates.map((d) => addDays(d, 1))].sort()[0]! : period.from,
    to: dates.length ? [period.to, ...dates].sort().pop()! : period.to,
  };
  // Une seule lecture des achats : fenêtre des inventaires (consommation) ∪ périodes complètes des charges (double comptage).
  // Le coût des marchandises filtre lui-même les dates qui le concernent.
  const dedupWin = dedupPurchaseWindow(expenses, period);
  const fetch: Period = {
    from: dedupWin.from < wide.from ? dedupWin.from : wide.from,
    to: dedupWin.to > wide.to ? dedupWin.to : wide.to,
  };
  const A = schema.fixedAssets;
  const [org, sales, purchases, transfers, method, lastSyncAt, payrollInputs, pennylane, feeRules, deliveries, assets] =
    await allFor(dbx, [
      () => getOrganization(ctx, dbx),
      () => listSalesTotals(ctx, establishmentIds, period, dbx),
      () => purchaseLines(ctx, establishmentIds, fetch, dbx),
      // Transferts entre établissements (FIN-STOCK-008) : montants signés, jamais des achats (exclus du double comptage).
      () => transferValuesByCategoryUnchecked(ctx, establishmentIds, fetch, dbx),
      () => getValuationMethod(ctx, dbx),
      () => lastSalesImport(ctx, establishmentIds, dbx),
      async () => (sansSalaires ? AUCUN_SALAIRE : payrollCostInputs(ctx, establishmentIds, period, dbx)),
      () => pennylaneChargeInputs(ctx, establishmentIds, fetch, dbx),
      () =>
        parAffichage(dbx, ["commissions", ctx.organizationId, ...establishmentIds], () =>
          feeRulesUnchecked(ctx, establishmentIds, dbx),
        ),
      () => deliveriesWithoutInvoiceUnchecked(ctx, establishmentIds, period, dbx),
      // Immobilisations achetées (FIN-008) : leur facture sort des charges du jour, leur coût est réparti sur leur durée d'usage.
      () =>
        parAffichage(dbx, ["biens", ctx.organizationId, ...establishmentIds], async () =>
          establishmentIds.length
            ? dbx
                .select({
                  id: A.id,
                  establishmentId: A.establishmentId,
                  label: A.label,
                  acquiredOn: A.acquiredOn,
                  amountHt: A.amountHt,
                  usefulLifeMonths: A.usefulLifeMonths,
                  disposedOn: A.disposedOn,
                  purchaseInvoiceId: A.purchaseInvoiceId,
                  pennylaneRecordId: A.pennylaneRecordId,
                })
                .from(A)
                .where(
                  and(
                    eq(A.organizationId, ctx.organizationId),
                    inArray(A.establishmentId, establishmentIds),
                    eq(A.financing, "achat"),
                  ),
                )
            : [],
        ),
    ]);
  const platformPaid = await platformPaidSales(
    ctx,
    establishmentIds,
    period,
    paymentsOfRules(feeRules as FeeRule[]),
    dbx,
  );
  return {
    isDemo: org?.isDemo ?? false,
    inventories,
    expenses,
    sales,
    /** Tickets réglés à une plateforme par une ligne de paiement (C19-308) : pour les commissions seulement. */
    platformPaid: platformPaid as readonly FeeSale[] | undefined,
    purchases,
    transfers,
    method,
    lastSyncAt,
    payrollInputs,
    pennylane,
    feeRules: feeRules as FeeRule[],
    /** Livraisons reçues sans facture ALTAIR liée (C19-217) : signalées, jamais comptées. */
    deliveries: deliveries as UninvoicedDelivery[] | undefined,
    assets,
    books,
    /** Salaires et charges du comptable par mois (comptes 64), 20/12/2026. */
    booksPayroll: booksPayroll as BooksPayrollInput[] | undefined,
    /** Établissements dont les salaires du comptable couvrent plusieurs restaurants : non repris (C19-077). */
    booksPayrollShared: payrollShared as string[] | undefined,
    /** Jour de Paris de la lecture : un mois du comptable pas encore fini est « provisoire » (FI-06). */
    today: parisToday() as string | undefined,
  };
}

const booksOf = (ctx: AccessContext, establishmentIds: string[], dbx: DB) =>
  parAffichage(dbx, ["comptable", ctx.organizationId, ...establishmentIds], () =>
    booksRevenueInputs(ctx, establishmentIds, dbx),
  );

/**
 * Chiffre d'affaires HT seul d'une fenêtre et de ses sous-périodes : la même `Figure` que le résultat estimé, sans lire
 * ni calculer achats, charges, stocks et salaires, dont elle ne dépend pas (C10-083, objectif annuel du Budget).
 * Interne : l'appelant a vérifié « finance.view » et chaque établissement.
 */
export async function revenueReader(
  ctx: AccessContext,
  establishmentIds: string[],
  window: Period,
  dbx: DB = defaultDb,
): Promise<(p: Period) => Figure> {
  const [org, sales, lastSyncAt, { revenue: books }] = await allFor(dbx, [
    () => getOrganization(ctx, dbx),
    () => listSalesTotals(ctx, establishmentIds, window, dbx),
    () => lastSalesImport(ctx, establishmentIds, dbx),
    () => booksOf(ctx, establishmentIds, dbx),
  ]);
  const inputs: OperatingInputs = {
    isDemo: org?.isDemo ?? false,
    inventories: [],
    expenses: [],
    sales,
    purchases: [],
    transfers: [],
    method: "dernier_prix",
    lastSyncAt,
    payrollInputs: AUCUN_SALAIRE,
    pennylane: { invoices: [], mapping: new Map(), spreads: new Map(), decisions: new Map(), altairDocs: [] },
    platformPaid: [],
    feeRules: [],
    deliveries: [],
    assets: [],
    books,
    booksPayroll: [],
    booksPayrollShared: [],
    today: parisToday(),
  };
  return (p) => operatingResultFromInputs(inputs, p, establishmentIds, false).revenueHt;
}

/**
 * Chiffre d'affaires du comptable par mois (comptes 70 lus dans Pennylane à chaque lecture) pour chaque établissement relié.
 * Une société Pennylane partagée par plusieurs établissements n'est comptée qu'une fois (sur le premier).
 */
async function booksRevenueInputs(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  if (!establishmentIds.length)
    return { revenue: [], payroll: [] as BooksPayrollInput[], payrollShared: [] as string[] };
  const IC = schema.integrationConnections;
  const rows = await dbx
    .select({ establishmentId: IC.establishmentId, cfg: IC.publicConfig })
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, ctx.organizationId),
        eq(IC.provider, "pennylane"),
        inArray(IC.establishmentId, establishmentIds),
        sql`${IC.secretEnc} IS NOT NULL`,
      ),
    );
  const seen = new Set<string>();
  const out: BooksRevenueInput[] = [];
  const payroll: BooksPayrollInput[] = [];
  const payrollShared: string[] = [];
  const siblings = rows.length ? await companySiblings(ctx, establishmentIds, dbx) : [];
  for (const r of rows.sort((a, b) => String(a.establishmentId).localeCompare(String(b.establishmentId)))) {
    const cfg = (r.cfg ?? {}) as {
      companyId?: string | null;
      booksRevenue?: Record<string, string | null>;
      booksPayroll?: Record<string, BooksPayrollMonth | null>;
    };
    const key = cfg.companyId ? `pl:${cfg.companyId}` : `est:${r.establishmentId}`;
    if (seen.has(key) || !r.establishmentId) continue;
    seen.add(key);
    const others = siblings.filter((x) => x.id === r.establishmentId);
    const sharedWith = others.map((x) => x.other);
    for (const [month, amountHt] of Object.entries(cfg.booksRevenue ?? {}))
      if (amountHt && /^\d{4}-\d{2}$/.test(month))
        out.push({ establishmentId: r.establishmentId, month, amountHt, sharedWith });
    const months = Object.entries(cfg.booksPayroll ?? {}).filter(([month, p]) => p && /^\d{4}-\d{2}$/.test(month));
    if (others.some((x) => x.staff)) {
      if (months.length) payrollShared.push(r.establishmentId);
      continue;
    }
    for (const [month, p] of months) payroll.push({ establishmentId: r.establishmentId, month, payroll: p! });
  }
  return { revenue: out, payroll, payrollShared };
}

/**
 * Autres restaurants de la même société, sans Pennylane à eux, qui emploient du personnel ou enregistrent des ventes. Les
 * comptes de la société les couvrent tous : reprendre ses salaires (C19-077) ou son chiffre d'affaires (C19-081) sur un seul
 * restaurant lui donnerait ceux des autres, et les compterait deux fois dans la vue du groupe.
 */
async function companySiblings(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const { rows } = await dbx.execute<{ id: string; other: string; staff: boolean }>(sql`
    SELECT id, other, staff FROM (
      SELECT e.id, o.id AS other,
        EXISTS (SELECT 1 FROM employees p
          WHERE p.establishment_id = o.id AND p.organization_id = o.organization_id) AS staff,
        EXISTS (SELECT 1 FROM sales_entries s
          WHERE s.establishment_id = o.id AND s.organization_id = o.organization_id) AS sales
      FROM establishments e
      JOIN establishments o
        ON o.organization_id = e.organization_id AND o.company_id = e.company_id AND o.id <> e.id
      WHERE e.organization_id = ${ctx.organizationId} AND e.id IN ${establishmentIds}
        AND NOT EXISTS (
          SELECT 1 FROM integration_connections c
          WHERE c.establishment_id = o.id AND c.provider = 'pennylane' AND c.secret_enc IS NOT NULL
        )
    ) t
    WHERE staff OR sales`);
  return rows;
}

/** Mois (AAAA-MM) : premier et dernier jour. */
function monthBounds(month: string): Period {
  return { from: `${month}-01`, to: addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1) };
}

/** CA du comptable d'un mois ; `sharedWith` : autres restaurants de la société que ce montant couvre aussi (C19-081). */
export interface BooksRevenueInput {
  establishmentId: string;
  month: string;
  amountHt: string;
  sharedWith?: readonly string[];
}

/**
 * Le chiffre d'affaires du comptable tient lieu de ventes, mois par mois, pour un établissement sans vente de caisse ce
 * mois-là (C19-080 : une caisse branchée en juin ne fait pas disparaître janvier à mai). Audit Finance FI-06 (v0.599) : le
 * comptable donne un montant par mois, jamais par jour. Un mois n'est donc compté que s'il est entièrement dans la période
 * (aucun CA inventé jour par jour ou heure par heure) ; un mois pas encore fini (mois en cours) est « provisoire ». Les mois
 * coupés par la période sont rendus pour l'avertissement.
 * Société à plusieurs restaurants (C19-081) : le montant les couvre tous. Il ne compte que si tous sont dans la vue, moins
 * les ventes de caisse déjà comptées ce mois-là ; sinon le mois est rendu dans `sharedMonths`, pour l'avertissement.
 */
export function booksSales(
  books: readonly BooksRevenueInput[],
  ests: Set<string>,
  period: Period,
  today: string,
  till: readonly { establishmentId: string; businessDate: string; amountHt: string }[] = [],
): { sales: SaleInput[]; cutMonths: string[]; sharedMonths: string[] } {
  const sales: SaleInput[] = [];
  const cut = new Set<string>();
  const shared = new Set<string>();
  const tillOf = new Map<string, Money>();
  if (books.length)
    for (const x of till) {
      if (x.businessDate < period.from || x.businessDate > period.to) continue;
      const k = `${x.establishmentId}|${x.businessDate.slice(0, 7)}`;
      tillOf.set(k, (tillOf.get(k) ?? Money.zero()).add(Money.of(x.amountHt)));
    }
  for (const b of books) {
    if (!ests.has(b.establishmentId)) continue;
    const m = monthBounds(b.month);
    if (m.to < period.from || m.from > period.to) continue;
    const covered = [b.establishmentId, ...(b.sharedWith ?? [])];
    const tillFor = (id: string) => tillOf.get(`${id}|${b.month}`);
    if (!covered.every((id) => ests.has(id))) {
      if (!tillFor(b.establishmentId)) shared.add(b.month);
      continue;
    }
    if (covered.every((id) => tillFor(id))) continue;
    if (m.from < period.from || m.to > period.to) {
      cut.add(b.month);
      continue;
    }
    const known = covered.map(tillFor).filter((x): x is Money => !!x);
    const rest = Money.of(b.amountHt).sub(Money.sum(known)).round();
    // La caisse dépasse déjà la saisie du comptable (mois pas fini de saisir) : elle suffit.
    if (known.length && (rest.isNegative() || rest.isZero())) continue;
    sales.push({
      id: `compta:${b.establishmentId}:${b.month}`,
      businessDate: m.from,
      amountHt: rest.toFixed(),
      amountTtc: rest.toFixed(),
      covers: null,
      status: m.to >= today ? "provisional" : "real_unvalidated",
      batchId: BOOKS_BATCH,
      fromBooks: true,
    });
  }
  return { sales, cutMonths: [...cut].sort(), sharedMonths: [...shared].sort() };
}

const MONTH_NAMES = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthName = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

type PayrollEntries = Parameters<typeof computePayrollEstimate>[0];
/** Deux ans de mois pour un groupe de six sociétés. */
const KEPT_PAYROLLS = new CalculsGardes<ReturnType<typeof computePayrollEstimate>>(200);
/**
 * Masse salariale déjà calculée sur les mêmes heures gardées (`payrollCostInputs`, figées : toute modification en base donne un
 * autre objet). Le Pré-bilan et le Bénéfice demandent la même année pour le résultat et pour le taux d'impôt. Un mois fini
 * (C10-129) ne dépend que des semaines passées : un pointage du jour faisait recalculer les onze mois d'avant.
 * L'heure est dans la clé : « Calculé le » a une heure au plus. Les tranches d'un jour ou d'une semaine ne sont pas gardées.
 */
function keptPayroll(inputs: object, entries: PayrollEntries) {
  const { period, establishmentIds, payrollCharges, withDetail, isDemo, versions, notes, companyOf } = entries;
  if (!Object.isFrozen(inputs) || addDays(period.from, 27) > period.to) return computePayrollEstimate(entries);
  const key = JSON.stringify([
    new Date().toISOString().slice(0, 13),
    period,
    establishmentIds,
    payrollCharges,
    withDetail,
    entries.confidential,
    isDemo,
    // Rangés avec les semaines en cours, donc à comparer quand seul le passé sert de repère.
    versions,
    notes,
    companyOf,
    withDetail ? entries.employeeNames : null,
  ]);
  return KEPT_PAYROLLS.lire(passeSuffisant(inputs, period) ?? inputs, key, () => computePayrollEstimate(entries));
}

/**
 * Partie du calcul qui ne dépend pas de la période (rapprochement Pennylane, biens, lignes des établissements) : faite une fois
 * par jeu d'entrées et d'établissements, réutilisée par chaque tranche de la vue Bénéfice (NEW-001, audit vitesse 360° lot 7).
 * Partagée entre les tranches : jamais modifiée.
 */
function preparedInputs(inp: OperatingInputs, establishmentIds: readonly string[]) {
  const key = [...new Set(establishmentIds)].sort().join(",");
  let memo = preparedMemo.get(inp);
  if (!memo) preparedMemo.set(inp, (memo = new Map()));
  let prepared = memo.get(key);
  if (!prepared) memo.set(key, (prepared = prepareInputs(inp, new Set(establishmentIds))));
  return prepared;
}

/**
 * À appeler juste avant le premier `operatingResultFromInputs` d'un jeu d'entrées : le rangement des pièces, qui est la moitié
 * du calcul sur trois ans, est fait d'abord, puis le serveur répond aux autres personnes (C13-212). Mêmes chiffres.
 */
export async function readyInputs(inp: OperatingInputs, establishmentIds: readonly string[]): Promise<void> {
  preparedInputs(inp, establishmentIds);
  await auTourSuivant();
}
const preparedMemo = new WeakMap<OperatingInputs, Map<string, ReturnType<typeof prepareInputs>>>();

function prepareInputs(inp: OperatingInputs, ests: ReadonlySet<string>) {
  // FIN-008 : une facture inscrite au registre des immobilisations n'est pas une charge du jour ; sa dotation l'est.
  const assets = (inp.assets ?? []).filter((a) => ests.has(a.establishmentId));
  const assetInvoices = new Set(assets.map((a) => a.purchaseInvoiceId).filter((x): x is string => !!x));
  const assetRecords = new Set(assets.map((a) => a.pennylaneRecordId).filter((x): x is string => !!x));
  const transfers = inp.transfers.filter((p) => ests.has(p.establishmentId));
  const inventories = inp.inventories.filter((i) => ests.has(i.establishmentId));
  // Factures Pennylane catégorisées (FIN-PENNY-002) : jamais en double avec les achats ALTAIR ; elles remplacent les charges
  // saisies du même poste sur la même période (la saisie n'est qu'un secours).
  // Rapprochement pièce à pièce (FIN-001) : seule la même facture n'est comptée qu'une fois ; les achats de marchandises
  // Pennylane absents d'ALTAIR entrent dans le coût des marchandises.
  // Jumelles cherchées sur toute la fenêtre des pièces Pennylane (FIN-001) : une facture d'assurance saisie dans ALTAIR il y
  // a 5 mois écarte sa jumelle Pennylane étalée sur 12 mois, quel que soit le mois affiché.
  const docs = inp.pennylane.altairDocs.filter((d) => ests.has(d.establishmentId));
  const penny = pennylaneChargeLines({
    invoices: inp.pennylane.invoices.filter((x) => ests.has(x.establishmentId)),
    mapping: inp.pennylane.mapping,
    altairPurchases: docs,
    spreads: inp.pennylane.spreads,
    decisions: inp.pennylane.decisions,
  });
  // Bien lié à sa pièce Pennylane alors que la même facture existe dans les achats ALTAIR (jumelle FIN-001) : la facture
  // ALTAIR est aussi retirée, sinon le bien serait compté en entier ET amorti (une jumelle simple, jamais un relevé).
  // Pièce d'un bien qui récapitule plusieurs factures ALTAIR (« même pièce » confirmé) : elles sortent seulement si leur total
  // HT égale au centime le coût des biens liés à cette pièce (acompte et solde d'un four). Un relevé mixte (bien et
  // marchandises) ne retire rien : il est signalé, la facture ALTAIR du bien est à lier à la place.
  const docTotal = new Map(docs.map((d) => [d.invoiceId, d.totalHt] as const));
  const assetCostByRecord = new Map<string, Money>();
  for (const a of assets)
    if (a.pennylaneRecordId && a.amountHt)
      assetCostByRecord.set(
        a.pennylaneRecordId,
        (assetCostByRecord.get(a.pennylaneRecordId) ?? Money.of(0)).add(Money.of(a.amountHt)),
      );
  const mixedStatements: { label: string; assets: string; count: number; total: string | null; dates: string[] }[] = [];
  for (const x of penny.skipped) {
    if (x.reason !== "altair_purchases" || !assetRecords.has(x.recordId)) continue;
    if (!x.statementOf) {
      if (x.matchedInvoiceId) assetInvoices.add(x.matchedInvoiceId);
      continue;
    }
    const totals = x.statementOf.map((id) => docTotal.get(id) ?? null);
    const total = totals.every((t) => t !== null) ? Money.sum(totals.map((t) => Money.of(t!))) : null;
    const cost = assetCostByRecord.get(x.recordId) ?? null;
    if (total && cost && total.equals(cost)) {
      for (const id of x.statementOf) assetInvoices.add(id);
      continue;
    }
    mixedStatements.push({
      label: x.label,
      assets: assets
        .filter((a) => a.pennylaneRecordId === x.recordId)
        .map((a) => a.label)
        .join(", "),
      count: x.statementOf.length,
      total: total?.toFixed() ?? null,
      dates: [
        x.date,
        ...x.statementOf.map((id) => docs.find((d) => d.invoiceId === id)?.date).filter((d): d is string => !!d),
      ],
    });
  }
  // Jumelle proche (« à confirmer ») de la pièce d'un bien : rien n'est retiré avant la décision « même pièce » ; signalé.
  const assetNearTwins = penny.skipped.filter(
    (x) =>
      x.reason === "to_confirm" &&
      x.matchedInvoiceId &&
      assetRecords.has(x.recordId) &&
      !assetInvoices.has(x.matchedInvoiceId),
  );
  const purchases = inp.purchases.filter((p) => ests.has(p.establishmentId) && !assetInvoices.has(p.invoiceId));
  const pennyPurchases = penny.purchases
    .filter((p) => !assetRecords.has(p.invoiceId.split(":")[1] ?? ""))
    .map((p) => ({ ...p, status: "real_unvalidated" as DataStatus, source: "pennylane" as const }));
  const allPurchases = [...purchases, ...pennyPurchases];
  // Facture Pennylane reçue deux fois : Pennylane fait foi, rien n'est retiré, mais la charge comptée deux fois est dite
  // (C19-119). Le montant de chaque part suit sa période.
  const billed = [
    ...penny.lines.map((l) => ({ id: l.recordId, from: l.periodStart, to: l.periodEnd, ht: l.amountHt })),
    ...penny.purchases.map((p) => ({ id: p.invoiceId.split(":")[1] ?? "", from: p.date, to: p.date, ht: p.amountHt })),
  ].filter((x) => !assetRecords.has(x.id) && !Money.of(x.ht).isNegative());
  const billedIds = new Set(billed.map((x) => x.id));
  const twice = findDuplicates(
    inp.pennylane.invoices
      .filter((x) => billedIds.has(x.id))
      .map((x) => ({ ...x, supplier: x.thirdParty, paid: x.raw.payment_status === "fully_paid" })),
  );
  const pi = inp.payrollInputs;
  return {
    assets,
    assetRecords,
    transfers,
    inventories,
    docs,
    penny,
    mixedStatements,
    assetNearTwins,
    allPurchases,
    pennyPurchases,
    /** Factures qui peuvent couvrir une livraison ; un avoir n'en est pas une. */
    billed: [
      ...docs.filter((d) => !d.totalHt || !Money.of(d.totalHt).isNegative()),
      ...inp.pennylane.invoices.map((x) => ({ ...x, supplier: x.thirdParty })),
    ],
    billedTwice: billed.filter((x) => twice.has(x.id)),
    expenses: inp.expenses.filter((e) => !e.establishmentId || ests.has(e.establishmentId)),
    sales: inp.sales.filter((s) => ests.has(s.establishmentId)),
    payroll: {
      days: pi.days.filter((d) => ests.has(d.establishmentId)),
      bonuses: (pi.bonuses ?? []).filter((x) => ests.has(x.establishmentId)),
      contextDays: (pi.contextDays ?? []).filter((d) => ests.has(d.establishmentId)),
      // Heures faites hors de ces établissements : elles ne servent qu'au seuil des heures supplémentaires (C19-021).
      siblingDays: [...pi.days, ...pi.contextDays, ...pi.siblingDays].filter((d) => !ests.has(d.establishmentId)),
      companyOf: pi.companyOf,
      leaveDays: pi.leaveDays,
      versions: pi.versions.filter((v) => ests.has(v.establishmentId)),
      notes: pi.notes.filter((n) => ests.has(n.establishmentId)),
    },
  };
}

/** Une lecture peut servir toute la journée (C10-098) : le nombre de périodes gardées est borné. */
const KEPT_RESULTS = new CalculsGardes<ReturnType<typeof operatingResultFromInputs>>(12);

/**
 * Le même calcul, fait une seule fois tant que les données lues servent (C10-082). Mon argent demande le résultat de la même
 * période pour ses cartes, puis pour le total du tableau. Réservé à une période entière : les tranches (jusqu'à un an de
 * jours) ne sont pas gardées en mémoire. Résultat partagé : ne pas le modifier.
 */
export function operatingResultKept(
  inp: OperatingInputs,
  period: Period,
  establishmentIds: string[],
  withDetail: boolean,
) {
  const key = `${period.from}|${period.to}|${withDetail ? 1 : 0}|${establishmentIds.join(",")}`;
  return KEPT_RESULTS.lire(inp, key, () => operatingResultFromInputs(inp, period, establishmentIds, withDetail));
}

/**
 * Calcul pur du résultat estimé d'une période (ou d'une sous-période de la fenêtre lue) pour des établissements.
 * `amountOnly` : l'appelant ne garde que le montant (taux d'impôt).
 */
export function operatingResultFromInputs(
  inp: OperatingInputs,
  period: Period,
  establishmentIds: string[],
  withDetail: boolean,
  { amountOnly = false }: { amountOnly?: boolean } = {},
) {
  const ests = new Set(establishmentIds);
  const { assets, assetRecords, transfers, inventories, docs, penny, mixedStatements, ...prepared } = preparedInputs(
    inp,
    establishmentIds,
  );
  const { assetNearTwins, allPurchases, pennyPurchases, billedTwice, sales } = prepared;
  const touches = (a: string, b: string) => a <= period.to && b >= period.from;
  const pennyLines = penny.lines.filter((l) => touches(l.periodStart, l.periodEnd) && !assetRecords.has(l.recordId));
  // Les achats de marchandises Pennylane remplacent aussi une saisie du même poste sur les jours qu'ils couvrent.
  const pennyCover = [
    ...pennyLines,
    ...penny.purchases
      .filter((p) => touches(p.date, p.date))
      .map((p) => ({
        id: p.invoiceId,
        recordId: p.invoiceId,
        establishmentId: p.establishmentId,
        category: p.category,
        date: p.date,
        periodStart: p.date,
        periodEnd: p.date,
        amountHt: p.amountHt,
        label: "",
        supplier: p.supplier,
      })),
  ];
  const replaced = replacedByPennylane(prepared.expenses, pennyCover);
  // Mois finis passés par le comptable (comptes 64) : le vrai coût du personnel remplace l'estimation du planning, sauf si une
  // charge salariale est déjà saisie sur ce mois (audit « chiffres complets », 20/12/2026).
  const extraWarningsEarly: string[] = [];
  const booksPay = booksPayrollCharges(
    inp.booksPayroll ?? [],
    ests,
    period,
    inp.today ?? parisToday(),
    replaced.kept.filter(isPayrollCharge),
  );
  if (inp.booksPayrollShared?.some((id) => ests.has(id)))
    extraWarningsEarly.push(
      "Salaires du comptable non repris : ils couvrent plusieurs restaurants de la même société. Le coût du personnel vient du planning et des pointages de chaque restaurant.",
    );
  if (booksPay.length)
    extraWarningsEarly.push(
      `Salaires et charges des mois finis repris de la balance du comptable (Pennylane, comptes 64) : ${booksPay
        .map((b) => monthName(b.periodStart.slice(0, 7)))
        .join(", ")}. Ils remplacent l'estimation du planning sur ces mois.`,
    );
  const expenses = [
    ...replaced.kept,
    ...booksPay,
    ...pennyLines.map((l) => ({
      id: l.id,
      source: "pennylane" as const,
      establishmentId: l.establishmentId,
      category: l.category,
      periodStart: l.periodStart,
      periodEnd: l.periodEnd,
      amountHt: l.amountHt,
      status: "real_unvalidated" as DataStatus,
      supplier: l.supplier,
      decision: null,
      label: l.label,
    })),
  ];
  const extraWarnings = [
    ...extraWarningsEarly,
    ...pennylaneWarnings(
      penny.skipped.filter(
        (x) =>
          !(assetRecords.has(x.recordId) && ["uncategorized", "unmapped", "no_category"].includes(x.reason)) &&
          x.date <= period.to &&
          (x.until ?? x.date) >= period.from,
      ),
      period,
      replaced.replaced.filter((e) => touches(e.periodStart, e.periodEnd)).length,
    ),
  ];
  const doubled = billedTwice.filter((x) => touches(x.from, x.to));
  if (doubled.length) {
    const n = new Set(doubled.map((x) => x.id)).size;
    extraWarnings.push(
      `${pluriel(n, "facture Pennylane reçue deux fois", "factures Pennylane reçues deux fois")} (même fournisseur, même numéro, ${Money.sum(
        doubled.map((x) => Money.of(x.ht).mul(prorataFactor({ from: x.from, to: x.to }, period))),
      )
        .round()
        .toFixed()
        .replace(
          ".",
          ",",
        )} € HT) : la charge est comptée deux fois. Vérifiez dans Finance › Factures, puis supprimez le double dans Pennylane.`,
    );
  }
  const pennyCogs = pennyPurchases.filter((p) => p.date >= period.from && p.date <= period.to);
  if (pennyCogs.length)
    extraWarnings.push(
      `${Money.sum(pennyCogs.map((p) => Money.of(p.amountHt)))
        .round()
        .toFixed()
        .replace(
          ".",
          ",",
        )} € HT d'achats de marchandises lus dans Pennylane (${pluriel(new Set(pennyCogs.map((p) => p.invoiceId.split(":")[1])).size, "facture absente")} des achats ALTAIR) inclus dans le coût des marchandises.`,
    );
  const uninvoiced = amountOnly
    ? null
    : uninvoicedWarning(
        (inp.deliveries ?? []).filter(
          (d) => ests.has(d.establishmentId) && d.date >= period.from && d.date <= period.to,
        ),
        prepared.billed,
        expenses,
      );
  if (uninvoiced) extraWarnings.push(uninvoiced);
  const cogs = costOfGoodsInputs({ period, establishmentIds, inventories, purchases: [...allPurchases, ...transfers] });
  // Les charges « salaires et cotisations » saisies passent par FIN-PAYROLL-003 (et non FIN-RESULT-002).
  const dedup = detectDoubleCounting(
    expenses.filter((e) => !isPayrollCharge(e)),
    allPurchases,
    period,
  );
  const pi = inp.payrollInputs;
  const payrollEntries: PayrollEntries = {
    period,
    establishmentIds,
    ...prepared.payroll,
    // K-109 : sans « team.view », un établissement d'un seul salarié valorisé voit montants et heures masqués.
    payrollCharges: expenses.filter(isPayrollCharge),
    withDetail,
    confidential: false,
    employeeNames: withDetail ? pi.employeeNames : undefined,
    isDemo: inp.isDemo,
  };
  const payroll = keptPayroll(pi, payrollEntries);
  // Commissions des plateformes et redevances (FIN-FEES-001) : estimées sur les ventes, sauf les jours couverts par une
  // charge réelle du même poste (charge saisie, Pennylane, ou facture d'achat : son mois entier).
  const months = new Map<string, { periodStart: string; periodEnd: string }>();
  const monthOf = (d: string) => {
    const key = d.slice(0, 7);
    let m = months.get(key);
    if (!m) {
      const b = monthBounds(key);
      months.set(key, (m = { periodStart: b.from, periodEnd: b.to }));
    }
    return m;
  };
  // Le tri des doubles retire fournisseur et libellé : relus par identifiant.
  const textOf = new Map(expenses.map((e) => [e.id, `${e.supplier ?? ""} ${e.label ?? ""}`]));
  const real: RealCharge[] = [
    ...dedup.kept.map((e) => ({
      text: textOf.get(e.id),
      establishmentId: e.establishmentId,
      category: e.category,
      periodStart: e.periodStart,
      periodEnd: e.periodEnd,
    })),
    ...allPurchases.map((p) => ({
      establishmentId: p.establishmentId,
      category: p.category,
      text: p.supplier ?? undefined,
      ...monthOf(p.date),
    })),
  ];
  // Dotations (FIN-008) : chaque bien acheté du registre, sa pièce d'achat (liée ou retrouvée) étant sortie des charges.
  const dotations = depreciationExpenses(assets, period);
  if (dotations.length) {
    const total = Money.sum(
      dotations.map((d) => Money.of(d.amountHt).mul(prorataFactor({ from: d.periodStart, to: d.periodEnd }, period))),
    );
    extraWarnings.push(
      `Dotations aux amortissements estimées : ${pluriel(dotations.length, "bien")} du registre des immobilisations, ${total.round().toFixed().replace(".", ",")} € HT sur la période (coût d'achat réparti en ligne droite sur la durée d'usage, rangé dans « Autres charges »). Les pièces d'achat liées ne sont pas comptées le jour de l'achat. Le plan officiel reste celui de l'expert-comptable.`,
    );
  }
  // Bien sans pièce liée : amorti (le registre fait foi) ; si sa facture est aussi en charge, elle est comptée deux fois.
  const depreciated = new Set(dotations.map((d) => d.id));
  const unlinked = assets.filter(
    (a) => !a.purchaseInvoiceId && !a.pennylaneRecordId && depreciated.has(`dotation:${a.id}`),
  );
  if (unlinked.length)
    extraWarnings.push(
      `${pluriel(unlinked.length, "bien")} du registre des immobilisations sans pièce d'achat liée (${unlinked
        .slice(0, 5)
        .map((a) => a.label)
        .join(
          ", ",
        )}${unlinked.length > 5 ? "…" : ""}), mais amorti. Si la facture est aussi saisie en charge (achats, Pennylane ou charge saisie), elle est comptée deux fois.`,
    );
  for (const m of mixedStatements.filter((x) => x.dates.some((d) => d >= period.from && d <= period.to)))
    extraWarnings.push(
      `La pièce Pennylane ${m.label} liée au bien ${m.assets} récapitule ${m.count} factures ALTAIR pour ${m.total ? `${m.total.replace(".", ",")} € HT` : "un total inconnu"}, différent du coût du bien : rien n'est retiré des achats, le bien est donc compté deux fois (achat et dotation).`,
    );
  for (const x of assetNearTwins.filter(
    (t) =>
      (t.date <= period.to && (t.until ?? t.date) >= period.from) ||
      (t.statementOf ?? [t.matchedInvoiceId!]).some((id) => {
        const d = docs.find((y) => y.invoiceId === id)?.date;
        return !!d && d >= period.from && d <= period.to;
      }),
  ))
    extraWarnings.push(
      `Pièce Pennylane ${x.label} d'un bien du registre : ${x.statementOf ? `${x.statementOf.length} factures ALTAIR qu'elle semble récapituler (acompte et solde, par exemple) sont encore comptées` : "une facture ALTAIR proche (même fournisseur, date ou montant voisins) est encore comptée"} en charge. Si c'est la même pièce, confirmez « même pièce » dans Finance › Catégories Pennylane, sinon le bien est compté deux fois (achat et dotation).`,
    );
  const fees = estimateFees({
    rules: (inp.feeRules ?? []).filter((r) => ests.has(r.establishmentId)),
    sales: inp.platformPaid?.length ? [...sales, ...inp.platformPaid] : sales,
    real,
    period,
  });
  const feeReplaced = fees.detail.filter((d) => d.replacedDays > 0).length;
  if (feeReplaced)
    extraWarnings.push(
      `${pluriel(feeReplaced, "commission ou redevance estimée remplacée", "commissions ou redevances estimées remplacées")} par les charges réelles de la même plateforme ou du même poste sur les jours qu'elles couvrent.`,
    );
  // Par établissement et par mois (audit Finance 18/12, C19-080) : un mois sans aucune vente de caisse prend le CA du
  // comptable, même si un autre mois ou un autre établissement de la vue en a.
  const books = booksSales(inp.books ?? [], ests, period, inp.today ?? parisToday(), sales);
  const fromBooks = books.sales;
  if (books.cutMonths.length)
    extraWarnings.push(
      `Chiffre d'affaires du comptable connu par mois entier seulement : ${books.cutMonths.map(monthName).join(", ")} non compté sur cette période (aucun CA inventé jour par jour).`,
    );
  if (books.sharedMonths.length)
    extraWarnings.push(
      `Chiffre d'affaires du comptable non repris (${books.sharedMonths.map(monthName).join(", ")}) : il couvre plusieurs restaurants de la même société. Affichez tous ses restaurants ensemble pour le compter.`,
    );
  if (fromBooks.some((x) => x.status === "provisional"))
    extraWarnings.push(
      "Mois en cours : le comptable ne l'a peut-être pas fini de saisir. Chiffre d'affaires provisoire.",
    );
  return computeOperatingResult({
    period,
    sales: [
      ...sales.map((s) => ({
        id: s.id,
        businessDate: s.businessDate,
        amountHt: s.amountHt,
        amountTtc: s.amountTtc,
        covers: s.covers,
        seatedTtc: s.seatedTtc,
        status: s.dataStatus as DataStatus,
        batchId: s.batchId,
        lines: s.lines,
      })),
      ...fromBooks,
    ],
    expenses: dedup.kept.concat(cogs.expenses, payroll.charges, payroll.expenses, fees.expenses, dotations),
    lastSyncAt: inp.lastSyncAt,
    isDemo: inp.isDemo,
    cogs: cogs.detail,
    doubleCount: dedup.flags,
    valuationLabel: valuationLabel(inp.method),
    payroll,
    extraWarnings,
  });
}

/** Avertissements Pennylane d'une période : montants non comptés, par motif. */
function pennylaneWarnings(skipped: readonly PennylaneSkipped[], period: Period, replacedCount: number): string[] {
  const sum = (r: PennylaneSkipped["reason"][]) => {
    const xs = skipped.filter((x) => r.includes(x.reason));
    return { n: new Set(xs.map((x) => x.recordId)).size, total: Money.sum(xs.map((x) => Money.of(x.amountHt))) };
  };
  const fmt = (m: Money) => m.round().toFixed().replace(".", ",");
  const out: string[] = [];
  const unsorted = sum(["uncategorized", "unmapped", "no_category"]);
  if (unsorted.n)
    out.push(
      `${pluriel(unsorted.n, "facture Pennylane non catégorisée", "factures Pennylane non catégorisées")} ou à ranger (${fmt(unsorted.total)} € HT) : non ${accord(unsorted.n, "comptée")}, le résultat est surestimé. ${accord(unsorted.n, "Catégorisez-la", "Catégorisez-les")} dans Pennylane ou rangez la catégorie dans Finance › Catégories Pennylane.`,
    );
  const noHt = sum(["no_ht"]);
  if (noHt.n)
    out.push(`${pluriel(noHt.n, "facture")} Pennylane sans montant HT lisible : non ${accord(noHt.n, "comptée")}.`);
  const pay = sum(["payroll"]);
  if (pay.n)
    out.push(
      `${fmt(pay.total)} € HT de factures Pennylane « personnel » non ajoutés : la masse salariale vient du planning, des pointages et des contrats.`,
    );
  const twins = sum(["altair_purchases"]);
  if (twins.n)
    out.push(
      `${pluriel(twins.n, "facture Pennylane déjà présente", "factures Pennylane déjà présentes")} dans les achats ALTAIR (${fmt(twins.total)} € HT) : chaque pièce n'est comptée qu'une fois.`,
    );
  const near = sum(["to_confirm"]);
  if (near.n) {
    // Liste nominative (NEW-003) : jusqu'à 5 pièces, avec fournisseur, date et montant, pour les retrouver sans chercher.
    const docs = [...new Map(skipped.filter((x) => x.reason === "to_confirm").map((x) => [x.recordId, x])).values()];
    const fr = (d: string) => d.split("-").reverse().join("/");
    const list = docs
      .slice(0, 5)
      .map(
        (x) =>
          `${x.label}${x.supplier ? ` (${x.supplier})` : ""} du ${fr(x.date)}, ${fmt(Money.of(x.amountHt))} € HT${x.date < period.from ? ", facture d'un mois précédent étalée sur cette période" : ""}`,
      )
      .join(" ; ");
    out.push(
      `${pluriel(near.n, "facture")} Pennylane à confirmer (${fmt(near.total)} € HT) : ${list}${docs.length > 5 ? ` ; et ${pluriel(docs.length - 5, "autre")}` : ""}. Elles ressemblent à une facture d'achat ALTAIR sans correspondre exactement (numéro, fournisseur ou montant). Non comptées pour ne pas doubler la consommation : tranchez-les dans Finance › Catégories Pennylane (« Même pièce » ou « Pièce distincte, à compter »).`,
    );
  }
  if (replacedCount)
    out.push(
      `${pluriel(replacedCount, "charge saisie remplacée")} par les factures Pennylane du même poste (${accord(replacedCount, "conservée")}, non ${accord(replacedCount, "comptée")}).`,
    );
  return out;
}

/**
 * Factures fournisseurs Pennylane des établissements (mois civils complets autour de la fenêtre) et correspondances de
 * catégories de l'organisation. Interne : l'appelant a vérifié « finance.view » et les établissements.
 */
export async function pennylaneChargeInputs(
  ctx: AccessContext,
  establishmentIds: string[],
  window: Period,
  dbx: DB = defaultDb,
) {
  const mapping = new Map<string, CategoryTarget | null>();
  const spreads = new Map<string, number>();
  const decisions = new Map<string, MatchDecision>();
  if (!establishmentIds.length)
    return {
      invoices: [] as PennylaneInvoiceInput[],
      mapping,
      spreads,
      decisions,
      altairDocs: [] as AltairPurchaseDoc[],
    };
  const R = schema.pennylaneRecords,
    M = schema.pennylaneCategoryMappings,
    S = schema.pennylaneCategorySpreads,
    X = schema.pennylaneMatchDecisions;
  // Une pièce étalée (jusqu'à 12 mois) peut couvrir la fenêtre : lecture depuis 11 mois avant son début.
  const from = `${addDays(`${window.from.slice(0, 7)}-01`, -334).slice(0, 7)}-01`;
  const to = addDays(window.to, 31);
  const [rows, maps, spreadRows, altairDocs, decisionRows] = await allFor(dbx, [
    () =>
      dbx
        .select({
          id: R.id,
          establishmentId: R.establishmentId,
          date: R.date,
          number: R.number,
          thirdParty: R.thirdParty,
          raw: R.raw,
          categories: R.categories,
        })
        .from(R)
        .where(
          and(
            eq(R.organizationId, ctx.organizationId),
            inArray(R.establishmentId, establishmentIds),
            eq(R.kind, "supplier_invoice"),
            gte(R.date, from),
            lte(R.date, to),
            sql`${R.raw}->>'archived_at' IS NULL`,
          ),
        ),
    () =>
      parAffichage(dbx, ["rangement", ctx.organizationId], async () =>
        dbx.select({ key: M.categoryKey, target: M.target }).from(M).where(eq(M.organizationId, ctx.organizationId)),
      ),
    () =>
      parAffichage(dbx, ["étalement", ctx.organizationId], async () =>
        dbx.select({ key: S.categoryKey, months: S.months }).from(S).where(eq(S.organizationId, ctx.organizationId)),
      ),
    // Factures d'achat ALTAIR sur la même fenêtre (à 3 jours près de chaque bord), pour le seul rapprochement pièce à pièce.
    () => purchaseDocHeaders(ctx, establishmentIds, { from: addDays(from, -5), to: addDays(to, 5) }, dbx),
    // Décisions « même pièce / distincte » sur les quasi-jumelles (NEW-002).
    () =>
      parAffichage(dbx, ["même pièce", ctx.organizationId, ...establishmentIds], async () =>
        dbx
          .select({
            recordId: X.pennylaneRecordId,
            purchaseInvoiceId: X.purchaseInvoiceId,
            decision: X.decision,
            coveredInvoiceIds: X.coveredInvoiceIds,
          })
          .from(X)
          .where(and(eq(X.organizationId, ctx.organizationId), inArray(X.establishmentId, establishmentIds))),
      ),
  ]);
  for (const d of decisionRows)
    if (d.decision === "same" || d.decision === "distinct")
      decisions.set(d.recordId, {
        purchaseInvoiceId: d.purchaseInvoiceId,
        decision: d.decision,
        coveredInvoiceIds: Array.isArray(d.coveredInvoiceIds) ? d.coveredInvoiceIds : null,
      });
  for (const m of maps) mapping.set(m.key, isCategoryTarget(m.target) ? m.target : null);
  for (const r of spreadRows) spreads.set(r.key, r.months);
  return {
    spreads,
    decisions,
    altairDocs,
    invoices: rows
      .filter((r) => r.date)
      .map((r) => ({
        id: r.id,
        establishmentId: r.establishmentId,
        date: r.date!,
        number: r.number,
        thirdParty: r.thirdParty,
        raw: (r.raw ?? {}) as Record<string, unknown>,
        categories: r.categories ?? null,
      })),
    mapping,
  };
}

/** Totaux de tickets d'une période, relus seulement quand une vente a changé (vitesse, tour 29). */
const KEPT_TICKETS = new LectureGardee<Awaited<ReturnType<typeof ticketTotalsUncached>>>((v) =>
  v.reduce((n, r) => n + 1 + (r.batchIds?.length ?? 0), 0),
);
function ticketTotals(org: string, establishmentIds: string[], period: Period, dbx: DB) {
  const read = () => ticketTotalsUncached(org, establishmentIds, period, dbx);
  if (dbx !== defaultDb) return read();
  return KEPT_TICKETS.lire(
    `${org}|${[...establishmentIds].sort().join()}|${period.from}|${period.to}`,
    () => empreinteDe(dbx, [{ suivie: "sales_entries", org, scopes: establishmentIds, jours: period }]),
    read,
  );
}
async function ticketTotalsUncached(org: string, establishmentIds: string[], period: Period, dbx: DB) {
  const e = schema.salesEntries;
  const ref = sql`regexp_replace(${e.ticketRef}, '^[[:space:]]+|[[:space:]]+$', '', 'g')`;
  return dbx
    .select({
      tickets: sql<number>`count(DISTINCT (${e.establishmentId}, ${e.businessDate}, ${ref}))::int`,
      ttc: sql<string>`coalesce(sum(${e.amountTtc}), 0)::text`,
      ht: sql<string>`coalesce(sum(${e.amountHt}), 0)::text`,
      lines: sql<number>`count(*)::int`,
      v1Lines: sql<number>`(count(*) FILTER (WHERE coalesce(${e.formatVersion}, 1) <> 2))::int`,
      statuses: sql<string[] | null>`array_agg(DISTINCT ${e.dataStatus}::text)`,
      batchIds: sql<string[] | null>`array_agg(DISTINCT ${e.batchId}::text)`,
    })
    .from(e)
    .where(
      and(
        eq(e.organizationId, org),
        inArray(e.establishmentId, establishmentIds),
        gte(e.businessDate, period.from),
        lte(e.businessDate, period.to),
      ),
    );
}

/**
 * Tickets et tickets moyens calculés EN BASE (TEC-001) : le Centre de commande n'a besoin que de ces chiffres pour ses
 * trois périodes ; plus aucune ligne de vente n'est chargée en mémoire pour eux. Mêmes valeurs que getSalesMetrics.
 */
export async function getTicketMetrics(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [org, lastSyncAt, rows] = await allFor(dbx, [
    () => getOrganization(ctx, dbx),
    () => lastSalesImport(ctx, establishmentIds, dbx),
    async () => (establishmentIds.length ? await ticketTotals(ctx.organizationId, establishmentIds, period, dbx) : []),
  ]);
  const r = rows[0];
  return ticketFiguresFromTotals({
    period,
    lastSyncAt,
    isDemo: org?.isDemo ?? false,
    totals: {
      tickets: r?.tickets ?? 0,
      ttc: r?.ttc ?? "0",
      ht: r?.ht ?? "0",
      lines: r?.lines ?? 0,
      v1Lines: r?.v1Lines ?? 0,
      statuses: (r?.statuses ?? []) as DataStatus[],
      batchIds: r?.batchIds ?? [],
    },
  });
}

/**
 * Indicateurs de ventes (FIN-SALES-001 à 005) : TVA par taux, tickets, ticket moyen, modes de paiement (lignes de paiement
 * v2 comprises), répartitions par catégorie, famille, heure, service, canal, serveur, produits, remises et offerts.
 * Les champs absents des ventes importées restent « Donnée manquante ». Le détail par serveur exige « team.view ».
 */
export async function getSalesMetrics(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<SalesMetrics> {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [org, lastSyncAt, families, servicePeriods] = await Promise.all([
    getOrganization(ctx, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
    familyRulesForMetrics(ctx, dbx),
    servicePeriodsForMetrics(ctx, establishmentIds, dbx),
  ]);
  const suite = {
    families,
    servicePeriods,
    withServerDetail: hasPermission(ctx, "team.view"),
    lastSyncAt,
    isDemo: org?.isDemo ?? false,
  };
  const calculer = () => salesMetricsUncached(ctx, establishmentIds, period, suite, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : calcul direct.
  if (dbx !== defaultDb || !establishmentIds.length) return calculer();
  const P = schema.salesPayments,
    lieux = [...establishmentIds].sort();
  return KEPT_METRICS.lire(
    JSON.stringify([ctx.organizationId, lieux, period.from, period.to, suite.withServerDetail]),
    async () => {
      const lignes = await empreinteDe(dbx, [
        { suivie: "sales_entries", org: ctx.organizationId, scopes: lieux, jours: period },
        {
          table: P,
          where: and(
            eq(P.organizationId, ctx.organizationId),
            inArray(P.establishmentId, lieux),
            gte(P.businessDate, period.from),
            lte(P.businessDate, period.to),
          ),
        },
      ]);
      // Une nouvelle heure refait le calcul : l'heure « Calculé le » reste vraie, vieille d'une heure au plus.
      const heure = new Date().toISOString().slice(0, 13);
      return JSON.stringify([lignes, heure, families, [...servicePeriods], lastSyncAt, suite.isDemo]);
    },
    calculer,
  );
}

/**
 * Indicateurs déjà calculés, gardés tant qu'aucune vente, aucun paiement, aucune famille ni aucun horaire n'a changé
 * (vitesse, tour 110) : Résultat relisait chaque ligne de caisse du mois à chaque ouverture.
 */
const KEPT_METRICS = new LectureGardee<SalesMetrics>((v) =>
  [v.byCategory, v.byFamily, v.byHour, v.byService, v.byChannel, v.byServer, v.topProducts].reduce(
    (n, b) => n + b.rows.length * 8,
    100,
  ),
);

async function salesMetricsUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  suite: Pick<
    Parameters<typeof computeSalesMetrics>[0],
    "families" | "servicePeriods" | "withServerDetail" | "lastSyncAt" | "isDemo"
  >,
  dbx: DB,
): Promise<SalesMetrics> {
  const [sales, payments] = await Promise.all([
    listSales(ctx, establishmentIds, period, dbx),
    listSalePayments(ctx, establishmentIds, period, dbx),
  ]);
  await auTourSuivant();
  return computeSalesMetrics({
    ...suite,
    period,
    sales: sales.map((s) => ({
      id: s.id,
      establishmentId: s.establishmentId,
      businessDate: s.businessDate,
      ticketRef: s.ticketRef,
      amountHt: s.amountHt,
      amountTtc: s.amountTtc,
      vatRate: s.vatRate,
      vatAmount: s.vatAmount,
      covers: s.covers,
      paymentMethod: s.paymentMethod,
      status: s.dataStatus as DataStatus,
      batchId: s.batchId,
      formatVersion: s.formatVersion,
      category: s.category,
      product: s.product,
      quantity: s.quantity,
      soldTime: s.soldTime,
      service: s.service,
      channel: s.channel,
      serverName: s.serverName,
      discountTtc: s.discountTtc,
      compTtc: s.compTtc,
    })),
    payments: payments.map((p) => ({
      establishmentId: p.establishmentId,
      businessDate: p.businessDate,
      ticketRef: p.ticketRef,
      method: p.method,
      amountTtc: p.amountTtc,
      status: p.dataStatus as DataStatus,
      batchId: p.batchId,
    })),
  });
}
