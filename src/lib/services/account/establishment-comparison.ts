/**
 * Comparer les établissements (lot 6 Achats, 13/12/2026, demande du porteur : « pense comme un directeur d'exploitation ») :
 * établissements classés par ratio matière, pertes et écarts de stock, et résumé Achats du lundi envoyé par e-mail aux
 * membres qui l'ont demandé.
 * Chaque chiffre vient du moteur de son module, jamais recalculé ici :
 *  - CA HT et ratio matière : résultat estimé (`goodsAndRevenue`, droit « finance.view ») ;
 *  - achats : factures d'achat nettes des avoirs (`queryPurchaseLines`), à défaut les réceptions des commandes ;
 *  - pertes : pertes déclarées valorisées (hors retours au fournisseur, qui passent par une demande d'avoir) ;
 *  - écart de stock : écart inexpliqué entre les deux derniers inventaires validés (`theoreticalGap`) ;
 *  - écarts de livraison : centre d'alertes Achats (`supplierGaps`) ; avoirs : demandes en attente (`listCreditRequests`) ;
 *  - hausses de prix (résumé) : `priceRises`, au seuil de chaque établissement.
 * Lecture seule pour la page (aucun journal d'audit) ; l'envoi du lundi est réservé une fois par organisation et par semaine.
 */
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { chacun } from "@/lib/ops/chacun";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gt, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { Tx } from "@/lib/services/core/notification-commun";
import { assertPermission, hasPermission, type AccessContext, canReadResult } from "@/lib/auth/permissions";
import { Money, formatEUR, type Figure, type Period } from "@/lib/finance";
import { goodsHt, purchasesGap } from "@/lib/finance/purchases-check";
import { addDaysIso } from "@/lib/social/rules";
import { eurFigure, missingFigure } from "@/lib/reports/closing";
import { lastWeek, previousPeriod } from "@/lib/reports/period";
import {
  COMPARISON_KPIS,
  comparisonFlags,
  rankEstablishments,
  shareOfRevenue,
  weeklyDigestText,
  weeklyDigestTitle,
  type ComparisonKpi,
  type ComparisonRow,
  type DigestEstablishment,
} from "@/lib/purchasing/establishment-ranking";
import { todayParis } from "@/lib/web/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { withSideRatios } from "@/lib/services/team/my-money";
import { lateSalesOn } from "@/lib/services/finance/forecast";
import { goodsAndRevenue, type GoodsResult } from "@/lib/services/steering/reporting";
import { queryPurchaseLines } from "@/lib/services/finance/expenses";
import { theoreticalGap, validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { supplierGaps } from "@/lib/services/purchasing/supplier-control-ecarts";
import { listCreditRequests, pendingTotal } from "@/lib/services/finance/credit-requests-lecture";
import { priceRises } from "@/lib/services/purchasing/price-rises";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { CHANNEL_CODES, resolveEnabled } from "@/lib/notify/catalog";

/** Catégories d'achat comptées comme marchandises (ratio matière) : nourriture et boissons. */
const GOODS = new Set(["food", "beverage"]);
/** Écarts de livraison du comparatif : 30 jours, comme le centre d'alertes. Le résumé du lundi : la semaine écoulée. */
export const COMPARISON_GAP_DAYS = 30;

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

/** Au-dessous de cette part des livraisons reçues, les factures sont dites en retard. */
const INVOICED_SHARE = "0.75";
interface Purchases {
  figure: Figure;
  /** Valeur HT des livraisons reçues quand les factures en couvrent moins des trois quarts (C03-166), sinon null. */
  receivedAhead: Money | null;
}

/**
 * Achats de marchandises HT par établissement : factures nettes des avoirs (datées de la facture) ; un établissement sans
 * facture sur la période prend la valeur reçue de ses commandes (réceptions). Interne : droits vérifiés par l'appelant.
 */
async function purchasesByEstablishment(
  ctx: AccessContext,
  ids: string[],
  period: Period,
  isDemo: boolean,
  dbx: DB,
): Promise<Map<string, Purchases>> {
  const out = new Map<string, Purchases>();
  if (!ids.length) return out;
  const lines = await queryPurchaseLines(ctx, ids, period, dbx);
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    I = schema.purchaseItems;
  // Nourriture et boissons seulement, comme les factures en face : les produits d'entretien livrés gonflaient les
  // « marchandises » et faisaient croire à des factures en retard (C03-323).
  const received = await dbx
    .select({
      establishmentId: O.establishmentId,
      total: sql<string>`coalesce(sum(${L.receivedLineHt}), 0)::text`,
      n: sql<number>`count(*)::int`,
      unpriced: sql<number>`(count(*) filter (where ${L.unitPriceHt} = 0 and coalesce(${L.receivedUnitPriceHt}, 0) = 0))::int`,
    })
    .from(L)
    .innerJoin(O, eq(O.id, L.orderId))
    .innerJoin(I, eq(I.id, L.itemId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, ids),
        eq(O.status, "received"),
        gte(O.receivedDate, period.from),
        lte(O.receivedDate, period.to),
        inArray(I.category, [...GOODS]),
        gt(L.receivedQuantity, "0"),
      ),
    )
    .groupBy(O.establishmentId);
  for (const id of ids) {
    const mine = lines.filter((l) => l.establishmentId === id && GOODS.has(l.category));
    const r = received.find((x) => x.establishmentId === id);
    const unpriced = r?.unpriced
      ? [
          `${pluriel(r.unpriced, "produit reçu", "produits reçus")} sans prix : le total ne ${r.unpriced > 1 ? "les" : "le"} compte pas.`,
        ]
      : [];
    if (mine.length) {
      const invoiced = Money.sum(mine.map((l) => Money.of(l.amountHt)));
      // Une seule facture suffisait à cacher toutes les livraisons du mois, avec une fiabilité « élevée ».
      const delivered = Money.of(r?.total ?? "0");
      const late = invoiced.amount.lt(delivered.mul(INVOICED_SHARE).amount);
      const figure = eurFigure("compare.purchases", "Achats de marchandises HT", invoiced, {
        period,
        status: late ? "estimated" : "real_unvalidated",
        reliability: late ? "low" : "high",
        isDemo,
        formula: "Σ lignes « nourriture » et « boissons » des factures d'achat − avoirs, datées du jour de la facture",
        sources: ["Factures d'achat (saisies, lues ou Pennylane)"],
        evidence: [...new Set(mine.map((l) => l.invoiceId))],
        warnings: late
          ? [`Livraisons reçues sur la période : ${formatEUR(delivered)} HT. Des factures manquent encore.`]
          : [],
      });
      out.set(id, { figure, receivedAhead: late ? delivered : null });
      continue;
    }
    out.set(id, {
      receivedAhead: null,
      figure:
        r && r.n > r.unpriced
          ? eurFigure("compare.purchases", "Achats de marchandises HT", r.total, {
              period,
              status: "estimated",
              reliability: "medium",
              isDemo,
              formula:
                "Σ quantités livrées × prix livrés des produits « nourriture » et « boissons » reçus sur la période (aucune facture d'achat saisie)",
              sources: ["Réceptions des commandes ALTAIR"],
              warnings: [
                "Sans facture : valeur des réceptions (prix commandés ou corrigés à la réception), hors frais de livraison.",
                ...unpriced,
              ],
            })
          : missingFigure(
              "compare.purchases",
              "Achats de marchandises HT",
              "EUR",
              r?.n
                ? `Aucune facture, et ${pluriel(r.n, "produit reçu", "produits reçus")} sans prix connu.`
                : "Aucune facture ni réception de nourriture ou de boisson sur la période.",
              {
                period,
                formula: "Σ factures d'achat − avoirs, à défaut Σ réceptions",
                sources: ["Factures d'achat", "Réceptions"],
                isDemo,
              },
            ),
    });
  }
  return out;
}

/**
 * Sans facture détaillée ni réception, les achats de marchandises lus dans Pennylane ou saisis en charges (C19-129) : le ratio
 * matière les comptait déjà pendant que la colonne « Achats HT » disait « Donnée manquante ». Une consommation entre deux
 * inventaires n'est pas un achat : elle ne remplace rien.
 */
function purchasesOr(known: Figure, op: GoodsResult | null): Figure {
  if (known.value !== null || !op || op.cogsMethod.method !== "purchases") return known;
  const amount = goodsHt(op.chargesByCategory);
  if (amount === null) return known;
  return eurFigure("compare.purchases", "Achats de marchandises HT", amount, {
    period: known.period,
    status: "estimated",
    reliability: "medium",
    isDemo: known.isDemo,
    formula: "Charges « nourriture » et « boissons » de la période, comme dans Résultat",
    sources: ["Charges lues dans Pennylane ou saisies"],
    warnings: ["Aucune facture détaillée ni réception sur la période : montant des charges."],
  });
}

/** Pertes déclarées valorisées par établissement (hors retours au fournisseur). Interne : droit « stock.view » vérifié. */
async function lossesByEstablishment(
  ctx: AccessContext,
  ids: string[],
  period: Period,
  isDemo: boolean,
  dbx: DB,
): Promise<Map<string, Figure>> {
  const L = schema.stockLosses;
  const rows = ids.length
    ? await dbx
        .select({
          establishmentId: L.establishmentId,
          total: sql<string>`coalesce(sum(${L.value}), 0)::text`,
          n: sql<number>`count(*)::int`,
          unvalued: sql<number>`count(*) FILTER (WHERE ${L.value} IS NULL)::int`,
        })
        .from(L)
        .where(
          and(
            eq(L.organizationId, ctx.organizationId),
            inArray(L.establishmentId, ids),
            gte(L.lossDate, period.from),
            lte(L.lossDate, period.to),
            isNull(L.cancelledAt),
            ne(L.reason, "retour_fournisseur"),
          ),
        )
        .groupBy(L.establishmentId)
    : [];
  const out = new Map<string, Figure>();
  const o = {
    period,
    formula: "Σ pertes déclarées non annulées × coût unitaire (hors retours au fournisseur)",
    sources: ["Déclarations de pertes (casse, DLC, erreur, offert, repas du personnel…)"],
    isDemo,
  };
  for (const id of ids) {
    const r = rows.find((x) => x.establishmentId === id);
    // Aucune déclaration : on ne sait pas s'il n'y a eu aucune perte ou si rien n'a été déclaré ; 0 € affiché avec cette réserve.
    out.set(
      id,
      !r || r.n === 0
        ? eurFigure("compare.losses", "Pertes déclarées", Money.zero(), {
            ...o,
            status: "estimated",
            reliability: "low",
            warnings: ["Aucune perte déclarée sur la période : vérifiez que l'équipe les déclare."],
          })
        : r.n === r.unvalued
          ? missingFigure(
              "compare.losses",
              "Pertes déclarées",
              "EUR",
              `${pluriel(r.n, "perte déclarée")} sans coût connu.`,
              o,
            )
          : eurFigure("compare.losses", "Pertes déclarées", r.total, {
              ...o,
              status: "estimated",
              reliability: r.unvalued ? "low" : "medium",
              warnings: r.unvalued
                ? [`${pluriel(r.unvalued, "perte sans coût connu exclue", "pertes sans coût connu exclues")} du total.`]
                : [],
            }),
    );
  }
  return out;
}

/** Écart inexpliqué entre les deux derniers inventaires validés au plus tard le `asOf`. Interne : droit « stock.view » vérifié. */
async function lastStockGap(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string,
  isDemo: boolean,
  dbx: DB,
): Promise<{ figure: Figure; period: Period | null; salesIncomplete: boolean }> {
  const invs = (await validatedInventories(ctx, establishmentId, dbx)).filter((i) => i.countDate <= asOf);
  const missing = (reason: string) => ({
    figure: missingFigure("compare.stock_gap", "Écart de stock inexpliqué", "EUR", reason, {
      period: { from: asOf, to: asOf },
      formula: "Σ (consommation réelle − pertes − consommation théorique) × coût unitaire",
      sources: ["Inventaires validés", "Ventes × fiches techniques"],
      isDemo,
    }),
    period: null,
    salesIncomplete: false,
  });
  if (invs.length < 2) return missing("Deux inventaires validés sont nécessaires pour mesurer l'écart de stock.");
  const [closing, opening] = invs as [(typeof invs)[number], (typeof invs)[number]];
  const g = await theoreticalGap(ctx, opening.id, closing.id, dbx);
  return {
    figure: { ...g.figures.unexplained, key: "compare.stock_gap", label: "Écart de stock inexpliqué" },
    period: { from: opening.countDate, to: closing.countDate },
    salesIncomplete: g.salesIncomplete,
  };
}

/** Période habituelle de référence : les 90 jours qui précèdent. */
const USUAL_DAYS = 90;
const INCOMPLETE_WARNING = "Factures d'achat sans doute pas toutes arrivées : ratio trop bas, non classé.";

/**
 * Factures d'achat sans doute incomplètes (même règle que l'accueil et « Mon argent », C-02) : coût nourriture sous la moitié
 * de la part habituelle, soit à la même période l'an dernier, soit sur les 90 jours précédents (restaurant de moins d'un an).
 */
async function foodInvoicesIncomplete(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  ratio: string | null,
  dbx: DB,
): Promise<boolean> {
  if (ratio === null) return false;
  const lastYear = (d: string) => addDaysIso(d, -364);
  const refs = await Promise.all(
    [
      { from: lastYear(period.from), to: lastYear(period.to) },
      { from: addDaysIso(period.from, -USUAL_DAYS), to: addDaysIso(period.from, -1) },
    ].map((p) => goodsAndRevenue(ctx, [establishmentId], p, dbx)),
  );
  // Un ratio est déjà une part du CA : comparé tel quel, sur 100 € de ventes.
  const share = (v: string | null) => ({ purchasesHt: v, revenueHt: "100" });
  return refs.some((r) => purchasesGap(share(ratio), share(r.foodCostRatio.value)) !== null);
}

/**
 * Dernière vente reçue des restaurants à qui il manque au moins un cinquième des jours clos de la période (C19-124) : leurs
 * achats face à une partie des ventes donnaient le « moins bon » ratio matière à tort.
 */
async function salesLateSince(ctx: AccessContext, ids: string[], period: Period, today: string, dbx: DB) {
  const end = [period.to, addDaysIso(today, -1)].sort()[0]!;
  const length = (Date.parse(end) - Date.parse(period.from)) / 86_400_000 + 1;
  const late = await lateSalesOn(ctx, ids, period, today, dbx);
  return new Map(late.filter((l) => l.missing * 5 >= length).map((l) => [l.id, l.until] as const));
}
const lateWarning = (until: string) =>
  `Ventes reçues jusqu'au ${until.split("-").reverse().join("/")} seulement : ratio trop haut, non classé.`;

/**
 * Comparatif des établissements accessibles sur une période. Droit « purchases.view » ; chaque bloc selon le droit de son
 * module (ratio matière et CA : « finance.view » ; pertes et écart de stock : « stock.view »). Un bloc sans droit reste
 * « Donnée manquante » avec son motif.
 */
export async function compareEstablishments(ctx: AccessContext, period: Period, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const ests = (await listEstablishments(ctx, dbx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const ids = ests.map((e) => e.id);
  const isDemo = await orgIsDemo(ctx, dbx);
  const canFinance = canReadResult(ctx),
    canStock = hasPermission(ctx, "stock.view");
  const noRight = (key: string, label: string, unit: Figure["unit"], right: string) =>
    missingFigure(key, label, unit, `Réservé aux personnes qui ont le droit « ${right} ».`, {
      period,
      formula: "",
      sources: [],
      isDemo,
    });
  const asOf = period.to < today ? period.to : today;
  // Audit performance PERF-07 (v0.642) : écarts fournisseurs et avoirs lus une fois pour tous les établissements,
  // résultats et écarts de stock de chaque établissement lus en parallèle (771 requêtes en série auparavant).
  const [purchases, losses, allGaps, allCredits, lateSince, perEst] = await Promise.all([
    purchasesByEstablishment(ctx, ids, period, isDemo, dbx),
    canStock ? lossesByEstablishment(ctx, ids, period, isDemo, dbx) : Promise.resolve(new Map<string, Figure>()),
    supplierGaps(ctx, ids, asOf, dbx, COMPARISON_GAP_DAYS),
    listCreditRequests(ctx, ids, { status: "ouvertes" }, dbx),
    canFinance ? salesLateSince(ctx, ids, period, today, dbx) : new Map<string, string>(),
    Promise.all(
      ests.map(async (e) => {
        const [op, gap] = await Promise.all([
          canFinance ? goodsAndRevenue(ctx, [e.id], period, dbx) : null,
          canStock ? lastStockGap(ctx, e.id, asOf, isDemo, dbx) : null,
        ]);
        const shown = op ? await withSideRatios(ctx, [e.id], period, op, dbx) : null;
        const incomplete = op ? await foodInvoicesIncomplete(ctx, e.id, period, op.foodCostRatio.value, dbx) : false;
        return { op, gap, incomplete, foodCost: shown?.foodCostRatio ?? null };
      }),
    ),
  ]);
  const rows: ComparisonRow[] = [];
  for (const [i, e] of ests.entries()) {
    const { op, incomplete, foodCost: ratio } = perEst[i]!;
    // Chiffre d'affaires repris au comptable (mois entier) : la caisse arrêtée ne manque pas.
    const until = op?.revenueFromBooks === "all" ? null : (lateSince.get(e.id) ?? null);
    const revenue = op ? op.revenueHt : noRight("compare.revenue", "Chiffre d'affaires HT", "EUR", "Finance");
    // Même pourcentage que Mon argent, Budget et Résultat (C19-099) ; l'alerte « incomplet » garde la part du CA total.
    const foodCost = ratio
      ? {
          ...ratio,
          key: "compare.food_cost",
          label: "Ratio matière (coût nourriture)",
          warnings: [
            ...(until && ratio.value !== null ? [lateWarning(until)] : []),
            ...(incomplete ? [INCOMPLETE_WARNING] : []),
            ...ratio.warnings,
          ],
          reliability: ratio.value !== null && (incomplete || until) ? ("low" as const) : ratio.reliability,
        }
      : noRight("compare.food_cost", "Ratio matière (coût nourriture)", "percent", "Finance");
    const loss = canStock ? losses.get(e.id)! : noRight("compare.losses", "Pertes déclarées", "EUR", "Stocks");
    const gap = perEst[i]!.gap ?? {
      figure: noRight("compare.stock_gap", "Écart de stock inexpliqué", "EUR", "Stocks"),
      period: null,
      salesIncomplete: false,
    };
    const sg = allGaps.filter((g) => g.establishmentId === e.id);
    const credits = allCredits.filter((c) => c.req.establishmentId === e.id);
    const gapPeriod = { from: period.from, to: asOf };
    const figures: Record<ComparisonKpi, Figure> = {
      foodCost,
      purchases: purchasesOr(purchases.get(e.id)!.figure, op),
      losses: loss,
      lossRate: shareOfRevenue("compare.loss_rate", "Pertes / CA HT", loss, revenue),
      stockGap: gap.figure,
      supplierGaps: eurFigure(
        "compare.supplier_gaps",
        "Écarts de livraison à réclamer (HT)",
        Money.sum(sg.map((g) => g.overchargedHt)),
        {
          period: { from: gapPeriod.to, to: gapPeriod.to },
          status: "estimated",
          reliability: "medium",
          isDemo,
          formula: `Σ montants facturés en trop, non traités, sur les ${COMPARISON_GAP_DAYS} derniers jours (la facture, sinon le bon de livraison)`,
          sources: ["Bons de livraison lus", "Factures Pennylane rapprochées"],
          warnings: sg.length
            ? [`${pluriel(new Set(sg.map((g) => g.orderId)).size, "commande")} avec un écart à traiter.`]
            : [],
        },
      ),
      pendingCredits: eurFigure("compare.pending_credits", "Avoirs en attente (HT)", pendingTotal(credits), {
        period: { from: asOf, to: asOf },
        status: "estimated",
        reliability: "high",
        isDemo,
        formula: "Σ montant HT des demandes d'avoir à envoyer ou envoyées, sans réponse du fournisseur",
        sources: ["Demandes d'avoir"],
        warnings: credits.length ? [`${pluriel(credits.length, "demande")} en cours.`] : [],
      }),
    };
    rows.push({
      establishmentId: e.id,
      name: e.name,
      revenue,
      figures,
      purchasesIncomplete: incomplete,
      receivedAhead: purchases.get(e.id)!.receivedAhead,
      salesLateSince: until,
      stockGapPeriod: gap.period,
      stockSalesIncomplete: gap.salesIncomplete,
    });
  }
  const ranked = rankEstablishments(rows);
  return {
    period,
    previous: previousPeriod(period),
    rows: ranked,
    flags: comparisonFlags(rows),
    kpis: COMPARISON_KPIS,
    isDemo,
    access: { finance: canFinance, stock: canStock },
  };
}

/* ───────────── Résumé Achats du lundi ───────────── */

export const DIGEST_CATEGORY = "resume_achats";
const DIGEST_PAGE = "/achats/etablissements?p=semaine";
/** Heure de Paris à partir de laquelle le résumé du lundi part (rattrapé plus tard dans la semaine si ALTAIR était arrêté). */
export const DIGEST_HOUR = 8;

/** Contenu du résumé pour une personne (ses établissements, ses droits). */
export async function weeklyDigestFor(
  ctx: AccessContext,
  organizationName: string,
  week: Period,
  today: string,
  link: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const ests = (await listEstablishments(ctx, dbx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const ids = ests.map((e) => e.id);
  const name = new Map(ests.map((e) => [e.id, e.name]));
  const isDemo = await orgIsDemo(ctx, dbx);
  const canFinance = canReadResult(ctx),
    canStock = hasPermission(ctx, "stock.view");
  const [cur, prev, losses, gaps, credits, rises, lateSince] = await Promise.all([
    purchasesByEstablishment(ctx, ids, week, isDemo, dbx),
    purchasesByEstablishment(ctx, ids, previousPeriod(week), isDemo, dbx),
    canStock ? lossesByEstablishment(ctx, ids, week, isDemo, dbx) : Promise.resolve(null),
    supplierGaps(ctx, ids, week.to, dbx, 7),
    listCreditRequests(ctx, ids, { status: "ouvertes" }, dbx),
    priceRises(ctx, ids, today, dbx),
    canFinance ? salesLateSince(ctx, ids, week, today, dbx) : new Map<string, string>(),
  ]);
  const establishments: DigestEstablishment[] = [];
  for (const e of ests) {
    const op = canFinance ? await goodsAndRevenue(ctx, [e.id], week, dbx) : null;
    const gap = canStock ? await lastStockGap(ctx, e.id, week.to, isDemo, dbx) : null;
    // L'écart de stock n'apparaît que s'il porte sur un inventaire compté pendant la semaine (sinon il a déjà été signalé).
    const fresh = gap?.period && gap.period.to >= week.from ? gap : null;
    establishments.push({
      name: e.name,
      purchases: purchasesOr(cur.get(e.id)!.figure, op),
      receivedAhead: cur.get(e.id)!.receivedAhead,
      previousPurchases: prev.get(e.id)!.figure,
      foodCost: op ? (await withSideRatios(ctx, [e.id], week, op, dbx)).foodCostRatio : null,
      purchasesIncomplete: op ? await foodInvoicesIncomplete(ctx, e.id, week, op.foodCostRatio.value, dbx) : false,
      salesLateSince: op?.revenueFromBooks === "all" ? null : (lateSince.get(e.id) ?? null),
      losses: losses?.get(e.id) ?? null,
      stockGap: fresh?.figure ?? null,
      stockGapPeriod: fresh?.period ?? null,
      stockSalesIncomplete: fresh?.salesIncomplete ?? false,
    });
  }
  const alerts = rises.rows
    .filter((r) => r.alert && r.measure.pct !== null && r.measure.currentInWindow)
    .sort((a, b) => b.measure.pct!.comparedTo(a.measure.pct!));
  return weeklyDigestText(
    {
      organizationName,
      week,
      establishments,
      link,
      supplierGaps: gaps.map((g) => ({
        establishmentName: g.establishmentName,
        supplierName: g.supplierName,
        summary: g.summary,
        overchargedHt: g.overchargedHt.toFixed(),
      })),
      priceRises: alerts.map((r) => ({
        establishmentName: name.get(r.establishmentId) ?? "",
        itemName: r.item.name,
        pct: r.measure.pct!.toFixed(1),
        supplier: r.measure.current?.supplier ?? null,
      })),
      credits: {
        count: credits.length,
        totalHt: pendingTotal(credits).toFixed(),
        waitingOver7Days: credits.filter((c) => (c.waitingDays ?? 0) > 7).length,
      },
    },
    "{{prenom}}",
  );
}

/** Membres qui ont demandé le résumé (au moins un canal activé) parmi ceux qui voient les achats. */
async function digestSubscribers(dbx: DB, organizationId: string): Promise<string[]> {
  const users = await membersWith(dbx, organizationId, "purchases.view");
  if (!users.length) return [];
  const P = schema.notificationPreferences;
  const prefs = await dbx
    .select({ userId: P.userId, channel: P.channel, enabled: P.enabled })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), eq(P.category, DIGEST_CATEGORY), inArray(P.userId, users)));
  return users.filter((u) =>
    CHANNEL_CODES.some((c) =>
      resolveEnabled(DIGEST_CATEGORY, c, prefs.find((p) => p.userId === u && p.channel === c)?.enabled),
    ),
  );
}

/**
 * Envoi du résumé Achats du lundi (planificateur, toutes les 15 minutes) : à partir du lundi 8 h (Paris), une fois par
 * organisation et par semaine écoulée, aux membres qui l'ont demandé. Organisations de démonstration exclues. L'e-mail part
 * par la boîte Gmail connectée de l'organisation (centre de notifications) ; sans boîte, l'historique le dit.
 */
export async function runWeeklyPurchasingDigest(
  now = new Date(),
  appUrl: string | null = null,
  dbx: DB = defaultDb,
  opts: { hour?: number } = {},
): Promise<{ organizations: number; recipients: number }> {
  const today = todayParis(now);
  const hour =
    opts.hour ??
    Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).format(now),
    );
  const week = lastWeek(today);
  // Lundi avant 8 h : pas encore (les autres jours de la semaine, rattrapage si le lundi a été manqué).
  if (today === addDay(week.to, 1) && hour < DIGEST_HOUR) return { organizations: 0, recipients: 0 };
  const W = schema.purchasingWeeklyDigests;
  const orgs = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .leftJoin(W, and(eq(W.organizationId, schema.organizations.id), eq(W.weekFrom, week.from)))
    // Accès arrêté : la semaine n'est pas notée comme envoyée (C16-167).
    .where(and(eq(schema.organizations.isDemo, false), organisationOuverte(schema.organizations.id), isNull(W.id)));
  let organizations = 0,
    recipients = 0;
  const suite = chacun("résumé achats du lundi");
  for (const o of orgs) {
    try {
      const users = await digestSubscribers(dbx, o.id);
      // Personne n'a demandé le résumé : rien n'est réservé, il partira si quelqu'un le demande avant la fin de la semaine.
      if (!users.length) continue;
      const title = weeklyDigestTitle(week);
      const D = schema.notificationDeliveries;
      const toldTo = (tx: DB | Tx) =>
        tx
          .selectDistinct({ userId: D.userId })
          .from(D)
          .where(and(eq(D.organizationId, o.id), eq(D.category, DIGEST_CATEGORY), eq(D.title, title)))
          .then((rows) => rows.map((r) => r.userId));
      const already = await toldTo(dbx);
      let missed = 0;
      const prepared: { userId: string; mail: { subject: string; text: string } }[] = [];
      for (const u of users) {
        if (already.includes(u)) continue;
        const ctx = await loadAccessContext(u, o.id, dbx);
        if (!ctx || !hasPermission(ctx, "purchases.view")) continue;
        try {
          prepared.push({
            userId: u,
            mail: await weeklyDigestFor(
              ctx,
              o.name,
              week,
              today,
              appUrl && lienOuvrable(ctx, DIGEST_PAGE) ? `${appUrl}${DIGEST_PAGE}` : null,
              dbx,
            ),
          });
        } catch (e) {
          missed++;
          suite.rater(`préparation, organisation ${o.id}`, e);
        }
      }
      if (!prepared.length && (missed || !already.length)) continue;
      await dbx.transaction(async (tx) => {
        const [row] = await tx
          .insert(W)
          .values({ organizationId: o.id, weekFrom: week.from, recipients: already.length + prepared.length })
          .onConflictDoNothing()
          .returning({ id: W.id });
        if (!row) return;
        const told = await toldTo(tx);
        for (const p of prepared) {
          if (told.includes(p.userId)) continue;
          await dispatchNotification(tx, o.id, [p.userId], {
            category: DIGEST_CATEGORY,
            kind: DIGEST_CATEGORY,
            title: p.mail.subject,
            body: "Achats de la semaine, écarts de livraison, pertes, hausses de prix et avoirs en attente.",
            href: DIGEST_PAGE,
            email: ({ firstName }) => ({ subject: p.mail.subject, text: p.mail.text.replace("{{prenom}}", firstName) }),
          });
        }
        // Un résumé n'a pas pu être préparé : la semaine reste ouverte pour cette personne, sans rien renvoyer aux autres (C16-191).
        if (missed) await tx.delete(W).where(eq(W.id, row.id));
        if (prepared.length) organizations++;
        recipients += prepared.length;
      });
    } catch (e) {
      suite.rater(`organisation ${o.id}`, e);
    }
  }
  suite.conclure();
  return { organizations, recipients };
}

const addDay = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** La personne reçoit-elle le résumé par e-mail ? (case de la page Comparer les établissements). */
export async function digestEmailEnabled(ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> {
  const P = schema.notificationPreferences;
  const [p] = await dbx
    .select({ enabled: P.enabled })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.userId, ctx.userId),
        eq(P.category, DIGEST_CATEGORY),
        eq(P.channel, "email"),
      ),
    );
  return resolveEnabled(DIGEST_CATEGORY, "email", p?.enabled);
}
