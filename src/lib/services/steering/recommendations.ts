/**
 * Recommandations ALTAIR (v0.98) : assemble les moteurs déterministes existants (hausses de prix, offres fournisseurs,
 * menu engineering, ventes importées, budget du mois) en actions concrètes classées par gravité et par impact estimé.
 * Fonctionne sans clé d'IA. Chaque source n'est lue que si le rôle peut ouvrir l'écran correspondant ; une source
 * en erreur n'empêche pas les autres (elle est signalée dans `unavailable`). Lecture seule : rien n'est écrit.
 */
import { and, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import { addDays } from "@/lib/finance/recurrence";
import { MENU_QUADRANTS } from "@/lib/finance/menu-engineering";
import {
  SALES_LOOKBACK_DAYS,
  SALES_REFERENCE_WEEKS,
  annualize,
  impactFigure,
  monthPace,
  priceToGroupMargin,
  rankRecommendations,
  salesAnomalies,
  salesAnomalyText,
  totalImpact,
  type Recommendation,
} from "@/lib/intelligence/rules";
import {
  RECO_DECIDE,
  recoDomain,
  splitRecommendations,
  type FollowStatus,
  type FollowedReco,
  type SplitResult,
} from "@/lib/intelligence/follow-up";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { offersOverview } from "@/lib/services/purchasing/supplier-offers";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { budgetVsActual } from "@/lib/services/finance/budget";
import { listEstablishments } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";

/** Fenêtre d'analyse de la carte : 90 jours de ventes, ramenés à 12 mois pour l'impact. */
export const MENU_WINDOW_DAYS = 90;
/** Écart de ratio (points) à partir duquel un dépassement d'objectif devient une recommandation. */
export const RATIO_GAP_PTS = new D(2);

const eur = (m: Money) => formatEUR(m);
const pctFr = (d: D) => `${d.toString().replace(".", ",")} %`;
const num = (s: string) => s.replace(".", ",");
/** Prix unitaire stocké à 6 décimales : affiché sans zéros inutiles, au moins 2 décimales. */
const price = (s: string) => {
  const d = toDecimal(s).toDecimalPlaces(4);
  return (d.decimalPlaces() < 2 ? d.toFixed(2) : d.toString()).replace(".", ",");
};

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

/** CA HT par jour et par établissement (ventes importées), lignes de l'organisation seulement. */
async function dailySales(ctx: AccessContext, establishmentIds: string[], from: string, to: string, dbx: DB) {
  if (!establishmentIds.length) return [];
  const s = schema.salesEntries;
  return dbx
    .select({
      establishmentId: s.establishmentId,
      date: s.businessDate,
      revenueHt: sql<string>`sum(${s.amountHt})::text`,
    })
    .from(s)
    .where(
      and(
        eq(s.organizationId, ctx.organizationId),
        inArray(s.establishmentId, establishmentIds),
        gte(s.businessDate, from),
        lte(s.businessDate, to),
      ),
    )
    .groupBy(s.establishmentId, s.businessDate);
}

export interface RecommendationsResult {
  /** Recommandations à traiter (sans les ignorées ni les traitées récemment), avec l'action en attente éventuelle. */
  items: FollowedReco[];
  /** Traitées par une action depuis moins de TREATED_HIDE_DAYS jours, et ignorées en cours (v0.117). */
  treated: SplitResult["treated"];
  ignored: SplitResult["ignored"];
  total: ReturnType<typeof totalImpact>;
  /** Sources lues (libellés), et sources non lues faute de droit ou en erreur. */
  analysed: string[];
  unavailable: string[];
  computedAt: string;
}

/**
 * Recommandations pour une liste d'établissements accessibles (déjà résolue par le périmètre de l'écran).
 * `today` : date du jour à Paris (AAAA-MM-JJ).
 */
export async function listRecommendations(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<RecommendationsResult> {
  assertPermission(ctx, "ai.use");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const names = new Map((await listEstablishments(ctx, dbx)).map((r) => [r.e.id, r.e.name]));
  const isDemo = await orgIsDemo(ctx, dbx);
  const computedAt = new Date().toISOString();
  const items: Recommendation[] = [];
  const analysed: string[] = [],
    unavailable: string[] = [];
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);

  const run = async (label: string, allowed: boolean, fn: () => Promise<void>) => {
    if (!allowed) {
      unavailable.push(`${label} (non accessible pour ce rôle)`);
      return;
    }
    try {
      await fn();
      analysed.push(label);
    } catch (e) {
      console.error("[recommandations]", label, e);
      unavailable.push(`${label} (erreur de calcul)`);
    }
  };

  // 1. Hausses de prix fournisseurs au-delà du seuil réglé : négocier ou changer de fournisseur.
  await run("Hausses de prix fournisseurs", can("purchases.view") && establishmentIds.length > 0, async () => {
    const { rows } = await organizationPriceRises(ctx, today, {}, dbx);
    for (const r of rows.filter((x) => x.alert && x.measure.pct && x.measure.reference && x.measure.current)) {
      const m = r.measure;
      const big = m.pct!.gte(15);
      items.push({
        id: `achats.hausse.${r.item.id}`,
        domain: "achats",
        severity: big ? "important" : "conseil",
        title: `${r.item.name} : prix en hausse de ${pctFr(m.pct!)}`,
        finding: `${price(m.reference!.price)} → ${price(m.current!.price)} € HT / ${r.item.unit} entre le ${m.reference!.date.split("-").reverse().join("/")} et le ${m.current!.date.split("-").reverse().join("/")}${m.current!.supplier ? ` (${m.current!.supplier})` : ""}.`,
        action:
          "Demandez une remise ou un retour à l'ancien tarif, comparez avec un autre fournisseur, puis revoyez le prix des plats qui utilisent ce produit.",
        impact: r.impact.value ? r.impact : null,
        hypotheses: [
          "Volumes des 12 derniers mois maintenus.",
          `Seuil de hausse réglé : ${num(r.thresholdPct)} % sur ${r.windowDays} jours.`,
        ],
        confidence: r.impact.reliability === "high" ? "haute" : "moyenne",
        sources: ["Factures d'achat, réceptions et mercuriales"],
        href: `/achats/prix/${r.item.id}`,
        establishment: null,
      });
    }
  });

  // 2. Offres fournisseurs moins chères que le dernier prix payé.
  await run("Comparatif des offres fournisseurs", can("purchases.view") && establishmentIds.length > 0, async () => {
    for (const c of await offersOverview(ctx, dbx)) {
      if (!c.saving.value || !toDecimal(c.saving.value).gt(0) || !c.lastPaid) continue;
      const best = c.rows.find((r) => r.best);
      items.push({
        id: `achats.offre.${c.item.id}`,
        domain: "achats",
        severity: toDecimal(c.saving.value).gte(500) ? "important" : "conseil",
        title: `${c.item.name} : une offre moins chère existe${best ? ` chez ${best.offer.supplierName}` : ""}`,
        finding: `Dernier prix payé ${num(c.lastPaid.normalized?.toDecimalPlaces(2).toFixed(2) ?? "?")} € HT ${c.base.label}, meilleure offre ${num(c.best!.toDecimalPlaces(2).toFixed(2))} € HT ${c.base.label}.`,
        action:
          "Vérifiez la qualité et les conditions (franco, délais), puis commandez chez le fournisseur le moins cher ou utilisez l'offre pour négocier.",
        impact: c.saving,
        hypotheses: [
          "Quantités achetées sur 12 mois maintenues.",
          "Qualité et conditions de livraison équivalentes (à vérifier).",
        ],
        confidence: c.saving.reliability === "high" ? "haute" : "moyenne",
        sources: ["Offres fournisseurs", "Factures d'achat et réceptions"],
        href: `/achats/comparatif`,
        establishment: null,
      });
    }
  });

  // 3. Carte : chevaux de labour (prix à revoir) et poids morts (à retirer ou retravailler), 90 derniers jours.
  await run(
    "Rentabilité de la carte",
    can("recipes.view") && can("sales.view") && establishmentIds.length > 0,
    async () => {
      const period: Period = { from: addDays(today, -MENU_WINDOW_DAYS), to: addDays(today, -1) };
      const me = await menuEngineering(ctx, establishmentIds, period, dbx);
      if (!me.hasSales) return;
      const advice = (code: string) => MENU_QUADRANTS.find((q) => q.code === code)!.advice;
      for (const g of me.groups) {
        if (!g.marginThreshold) continue;
        for (const i of g.items) {
          if (i.quadrant === "plowhorse" && i.unitCost) {
            const p = priceToGroupMargin({
              unitPriceHt: i.unitPrice,
              unitCost: i.unitCost,
              groupMargin: g.marginThreshold,
            });
            if (!p) continue;
            const gain = annualize(p.deltaHt.mul(i.quantity), MENU_WINDOW_DAYS);
            items.push({
              id: `carte.prix.${i.key}`,
              domain: "carte",
              severity: "conseil",
              title: `${i.label} : très vendu mais peu rentable`,
              finding: `${num(i.quantity.toDecimalPlaces(0).toFixed(0))} vendus en ${MENU_WINDOW_DAYS} jours à ${eur(i.unitPrice.round())} HT en moyenne pour un coût matière de ${eur(i.unitCost.round())} : marge ${eur(i.unitMargin!.round())}, contre ${eur(g.marginThreshold.round())} en moyenne pour les ${g.label.toLowerCase()}.`,
              action: `${advice("plowhorse")} Prix moyen HT qui rejoint la marge moyenne du groupe : ${eur(p.priceHt)} (+${eur(p.deltaHt)}).`,
              impact: impactFigure({
                key: `reco.carte.${i.key}`,
                label: "Marge supplémentaire sur 12 mois (à volume constant)",
                value: gain,
                isDemo,
                computedAt,
                formula: `(prix conseillé − prix moyen actuel) × quantité vendue sur ${MENU_WINDOW_DAYS} jours × 365 ÷ ${MENU_WINDOW_DAYS}`,
                sources: ["Ventes importées (format v2)", "Fiches techniques"],
                period,
                reliability: me.coverage.reliability === "high" ? "medium" : "low",
                warnings: ["Une hausse de prix peut réduire les ventes : volume supposé constant."],
              }),
              hypotheses: [
                "Volumes des 90 derniers jours maintenus sur 12 mois.",
                "Coût matière au prix d'achat actuel.",
              ],
              confidence: "moyenne",
              sources: ["Rentabilité de la carte (ventes × fiches techniques)"],
              href: "/menus/engineering",
              establishment: null,
              proposal: { kind: "price_change", matchKey: i.key },
            });
          } else if (i.quadrant === "dog") {
            items.push({
              id: `carte.retirer.${i.key}`,
              domain: "carte",
              severity: "conseil",
              title: `${i.label} : peu vendu et peu rentable`,
              finding: `${num(i.quantity.toDecimalPlaces(0).toFixed(0))} vendus en ${MENU_WINDOW_DAYS} jours, marge unitaire ${i.unitMargin ? eur(i.unitMargin.round()) : "Donnée manquante"} sous la moyenne des ${g.label.toLowerCase()}.`,
              action: advice("dog"),
              impact: null,
              hypotheses: ["Classement Kasavana et Smith par type de plat (règle des 70 %)."],
              confidence: "moyenne",
              sources: ["Rentabilité de la carte (ventes × fiches techniques)"],
              href: "/menus/engineering",
              establishment: null,
            });
          }
        }
      }
    },
  );

  // 4. Ventes : jours anormalement bas ou sans vente importée, par établissement.
  await run("Ventes des 7 derniers jours", can("sales.view") && establishmentIds.length > 0, async () => {
    const from = addDays(today, -(SALES_LOOKBACK_DAYS + 7 * SALES_REFERENCE_WEEKS));
    const rows = await dailySales(ctx, establishmentIds, from, addDays(today, -1), dbx);
    for (const id of establishmentIds) {
      const name = names.get(id) ?? "Établissement";
      for (const a of salesAnomalies(
        rows.filter((r) => r.establishmentId === id),
        today,
      )) {
        const t = salesAnomalyText(a, name);
        const lost = a.actual ? a.reference.sub(a.actual) : a.reference;
        items.push({
          id: `ventes.${a.kind}.${id}.${a.date}`,
          domain: "ventes",
          severity: a.kind === "baisse" && a.gapPct!.lte(-35) ? "important" : "conseil",
          ...t,
          impact:
            a.kind === "baisse"
              ? impactFigure({
                  key: `reco.ventes.${id}.${a.date}`,
                  label: "Écart à la moyenne du même jour",
                  value: lost,
                  isDemo,
                  computedAt,
                  formula: `moyenne HT des mêmes jours de semaine (${a.referenceDays} sur ${SALES_REFERENCE_WEEKS} semaines) − CA HT du jour`,
                  sources: ["Ventes importées"],
                  period: { from: a.date, to: a.date },
                  reliability: "medium",
                })
              : null,
          hypotheses: [
            `Référence : moyenne des ${a.referenceDays} mêmes jours de semaine des ${SALES_REFERENCE_WEEKS} semaines précédentes.`,
            "Baisse signalée à partir de −20 % (réglage ALTAIR, pas une norme).",
          ],
          confidence: a.kind === "aucune_vente" ? "faible" : "moyenne",
          sources: ["Ventes importées"],
          href: `/ventes?e=${id}`,
          establishment: name,
        });
      }
    }
  });

  // 5. Objectifs du mois : rythme nécessaire et ratios au-dessus de l'objectif (par établissement ayant un budget).
  await run("Objectifs du mois", can("finance.view") && establishmentIds.length > 0, async () => {
    const month = today.slice(0, 7);
    for (const id of establishmentIds) {
      const b = await budgetVsActual(ctx, [id], month, today, dbx);
      if (!b.complete || !b.current) continue;
      const name = names.get(id) ?? "Établissement";
      const rev = b.lines.find((l) => l.key === "revenueHt")!;
      const pace = monthPace({
        target: rev.target,
        actualToDate: rev.actual.value,
        elapsed: b.elapsed,
        daysInMonth: b.daysInMonth,
      });
      if (pace && rev.attainment && toDecimal(rev.attainment).lt(100)) {
        items.push({
          id: `budget.rythme.${id}`,
          domain: "budget",
          severity: toDecimal(rev.attainment).lt(85) ? "important" : "conseil",
          title: `${name} : ${eur(pace.perDay)} HT par jour pour atteindre l'objectif du mois`,
          finding: `${eur(Money.of(rev.actual.value!))} HT réalisés à date pour un objectif mensuel de ${eur(Money.of(rev.target!))} HT (${num(rev.attainment)} % de l'objectif à date). Reste ${eur(pace.remaining)} HT sur ${pace.daysLeft} jour(s).`,
          action:
            "Mettez en avant les plats à forte marge, relancez les devis et réservations de groupe en attente, et vérifiez que toutes les ventes sont importées.",
          impact: null,
          hypotheses: ["Jours calendaires restants : les jours de fermeture ne sont pas déduits."],
          confidence: rev.actual.reliability === "high" ? "haute" : "moyenne",
          sources: ["Budget du mois", "Ventes importées"],
          href: `/finance/budget?e=${id}`,
          establishment: name,
        });
      }
      const revenue = rev.actual.value ? Money.of(rev.actual.value) : null;
      for (const l of b.lines.filter(
        (x) => x.unit === "percent" && x.gapPts && toDecimal(x.gapPts).gte(RATIO_GAP_PTS),
      )) {
        const over = revenue ? revenue.mul(toDecimal(l.gapPts!)).div(100).round() : null;
        items.push({
          id: `budget.ratio.${l.key}.${id}`,
          domain: "budget",
          severity: toDecimal(l.gapPts!).gte(5) ? "important" : "conseil",
          title: `${name} : ${l.label.toLowerCase()} au-dessus de l'objectif de ${num(l.gapPts!)} points`,
          finding: `${num(l.actual.value ?? "?")} % réalisé à date contre ${num(l.target!)} % visé.`,
          action:
            l.key === "laborCostPct"
              ? "Comparez le planning aux couverts par service et ajustez les heures des services les plus calmes."
              : "Vérifiez les hausses de prix, les pertes et les portions ; revoyez les fiches techniques des plats les plus vendus.",
          impact: impactFigure({
            key: `reco.budget.${l.key}.${id}`,
            label: "Surcoût du mois à date par rapport à l'objectif",
            value: over,
            isDemo,
            computedAt,
            formula: "CA HT à date × écart en points ÷ 100",
            sources: ["Budget du mois", "Résultat estimé"],
            period: b.period,
            reliability: "medium",
          }),
          hypotheses: ["Résultat estimé à partir des données saisies et importées dans ALTAIR."],
          confidence: "moyenne",
          sources: ["Budget du mois", "Résultat estimé"],
          href: `/finance/budget?e=${id}`,
          establishment: name,
        });
      }
    }
  });

  const ranked = rankRecommendations(items);
  const split = await followUp(ctx, ranked, today, dbx);
  return {
    items: split.active,
    treated: split.treated,
    ignored: split.ignored,
    total: totalImpact(split.active.filter((r) => r.domain === "achats" || r.domain === "carte")),
    analysed,
    unavailable,
    computedAt,
  };
}

/** Actions de la file et recommandations ignorées de l'organisation, appliquées à la liste calculée (v0.117). */
async function followUp(ctx: AccessContext, ranked: Recommendation[], today: string, dbx: DB): Promise<SplitResult> {
  const A = schema.aiActions,
    R = schema.aiRecoDismissals;
  const ids = ranked.map((r) => r.id);
  const actions = ids.length
    ? await dbx
        .select({
          sourceKey: A.sourceKey,
          actionId: A.id,
          status: A.status,
          decidedAt: A.decidedAt,
          createdAt: A.createdAt,
        })
        .from(A)
        .where(and(eq(A.organizationId, ctx.organizationId), inArray(A.sourceKey, ids)))
    : [];
  const dismissals = await dbx
    .select({
      recoId: R.recoId,
      title: R.title,
      reason: R.reason,
      until: R.until,
      by: schema.users.displayName,
      createdAt: R.createdAt,
    })
    .from(R)
    .leftJoin(schema.users, eq(schema.users.id, R.dismissedBy))
    .where(and(eq(R.organizationId, ctx.organizationId), gt(R.until, today)));
  const present = new Set(ids);
  // Une recommandation ignorée qui n'apparaît plus n'est montrée qu'aux rôles qui peuvent agir sur son domaine.
  const visible = dismissals.filter((d) => {
    const dom = recoDomain(d.recoId);
    return present.has(d.recoId) || (!!dom && RECO_DECIDE[dom].every((p) => hasPermission(ctx, p)));
  });
  return splitRecommendations(
    ranked,
    actions.map((a) => ({
      sourceKey: a.sourceKey,
      actionId: a.actionId,
      status: a.status as FollowStatus,
      decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    })),
    visible.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
    today,
  );
}
