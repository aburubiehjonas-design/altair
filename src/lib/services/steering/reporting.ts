import { CalculsGardes } from "@/lib/cache/memes-entrees";
import { setImmediate as auTourSuivant } from "node:timers/promises";
import { allFor } from "@/lib/db/concurrency";
import { max, and, eq, gte, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canSeePayByPerson } from "@/lib/auth/permissions";
import { type Period, type OperatingResult, type Figure } from "@/lib/finance";
import { listSalesTotals } from "@/lib/services/finance/sales";
import { getOrganization } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { AUCUN_SALAIRE } from "@/lib/services/team/payroll-cost";
import { closedDaysPeriod } from "@/lib/web/scope";
import { loadOperatingInputs, type OperatingInputs, booksOf } from "@/lib/services/steering/reporting-entrees";
import {
  readyInputs,
  operatingResultKept,
  operatingResultFromInputs,
} from "@/lib/services/steering/reporting-resultat";
import { lastSalesImport, parisToday } from "@/lib/services/steering/reporting-commun";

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
