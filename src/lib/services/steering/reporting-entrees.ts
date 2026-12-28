/** Données lues pour calculer le résultat : ventes, achats, inventaires, livres et charges Pennylane. */
import { empreinteDe, LectureGardee } from "@/lib/cache/empreinte";
import { MemesEntrees } from "@/lib/cache/memes-entrees";
import { parAffichage } from "@/lib/cache/par-affichage";
import { allFor } from "@/lib/db/concurrency";
import { cache } from "react";
import { and, eq, inArray, sql, gte, lte } from "drizzle-orm";
import {
  type CategoryTarget,
  type MatchDecision,
  type PennylaneInvoiceInput,
  type AltairPurchaseDoc,
  isCategoryTarget,
} from "@/lib/pennylane/categories";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  type Period,
  type CogsPurchaseInput,
  type InventorySnapshot,
  addDays,
  Money,
  dedupPurchaseWindow,
  type BooksPayrollInput,
  type BooksPayrollMonth,
} from "@/lib/finance";
import { queryPurchaseLines, expenseInputsForDedup, purchaseDocHeaders } from "@/lib/services/finance/expenses";
import { listSalesTotals } from "@/lib/services/finance/sales";
import { getOrganization } from "@/lib/services/account/structure";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { transferValuesByCategoryUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import {
  deliveriesWithoutInvoiceUnchecked,
  type UninvoicedDelivery,
} from "@/lib/services/purchasing/uninvoiced-deliveries";
import { AUCUN_SALAIRE, payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { type FeeRule, type FeeSale } from "@/lib/finance/fee-estimates";
import { feeRulesUnchecked, platformPaidSales, paymentsOfRules } from "@/lib/services/purchasing/fee-rules";
import { lastSalesImport, parisToday } from "@/lib/services/steering/reporting-commun";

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

export const booksOf = (ctx: AccessContext, establishmentIds: string[], dbx: DB) =>
  parAffichage(dbx, ["comptable", ctx.organizationId, ...establishmentIds], () =>
    booksRevenueInputs(ctx, establishmentIds, dbx),
  );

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

/** CA du comptable d'un mois ; `sharedWith` : autres restaurants de la société que ce montant couvre aussi (C19-081). */
export interface BooksRevenueInput {
  establishmentId: string;
  month: string;
  amountHt: string;
  sharedWith?: readonly string[];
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
