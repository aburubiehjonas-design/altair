/**
 * Chiffres clés de l'accueil (audit 360°, chantier 08). Lecture seule : « finance.view » et « sales.view » (comme « Mon
 * argent »), pack Finance, filtrage par organisation et contrôle de chaque établissement dans les services appelés. Aucun
 * calcul financier nouveau : mêmes services, même comparaison que « Mon argent », donc les mêmes montants à période égale.
 */
import { and, eq, inArray, max } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { canReadResult, type AccessContext } from "@/lib/auth/permissions";
import type { PackCode } from "@/lib/modules/packs";
import {
  Money,
  comparisonPeriod,
  moneyCards,
  toDecimal,
  type Figure,
  type MoneyCard,
  type OperatingResult,
  type Period,
} from "@/lib/finance";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { closedDaysPeriod } from "@/lib/web/scope";
import { deMois, frDate, pastDay } from "@/lib/home/dates";
import {
  closedWeekdays,
  dayFigure,
  dayOccasion,
  goalShare,
  lastSalesDay,
  lateSales,
  monthLanding,
  withoutLastYear,
  tileChange,
  tileValue,
  unlikeDays,
  wholeEuros,
  type HomeTile,
} from "@/lib/home/figures";
import { pluriel } from "@/lib/format/pluriel";
import { purchasesGap } from "@/lib/finance/purchases-check";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { dailyActuals, enteredClosures, firstSalesUnchecked } from "@/lib/services/finance/forecast";
import { purchaseCostOverGoal } from "@/lib/services/finance/budget";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { yearCompareMode } from "@/lib/services/team/my-money";

export interface HomeFigures {
  tiles: HomeTile[];
  /** Période des chiffres du mois (jours terminés seulement) et la même un an avant. */
  period: Period;
  previous: Period;
  monthName: string;
  /** Aucune vente connue : l'accueil propose de relier la caisse au lieu de huit « Donnée manquante ». */
  noSales: boolean;
  /** Dernier jour de vente connu quand plus rien n'arrive depuis six semaines ; null si la caisse n'a jamais rien envoyé. */
  lastSale: string | null;
  /** Tous les restaurants affichés sont fermés aujourd'hui par une fermeture notée : l'absence de ventes est normale. */
  shut: boolean;
}

/** L'accueil montre-t-il des chiffres à cette personne ? */
export const canSeeHomeFigures = (ctx: AccessContext, packs: readonly PackCode[]) =>
  packs.includes("finance") && canReadResult(ctx);

/** Jours terminés avant de comparer le coût des achats à l'objectif du mois. */
const GOAL_AFTER_DAYS = 7;
const NO_LOSS = { amountHt: null, count: 0, unvalued: 0, lastAt: null };
const card = (cards: readonly MoneyCard[], key: MoneyCard["key"]) => cards.find((c) => c.key === key)!;

type Rows = Awaited<ReturnType<typeof dailyActuals>>;
type Forecast = Awaited<ReturnType<typeof calendarForecast>>;

/** Ventes du dernier jour reçu, comparées au même jour de la semaine un an avant. */
async function lastDayTile(
  ctx: AccessContext,
  last: ReturnType<typeof lastSalesDay>,
  {
    establishmentIds,
    today,
    e,
    money,
    meta,
  }: { establishmentIds: string[]; today: string; e: string; money: string; meta: Parameters<typeof dayFigure>[2] },
  dbx: DB,
): Promise<HomeTile> {
  if (last) {
    const ref = addDaysIso(last.date, -364);
    // Les mêmes restaurants des deux côtés : un restaurant sans ventes ce jour-là ne fausse pas l'évolution.
    const lastYear = await dailyActuals(ctx, last.establishmentIds, { from: ref, to: ref }, dbx);
    // L'un d'eux n'a rien vendu ce jour-là l'an dernier (pas encore ouvert, fermé) : la hausse ne voudrait rien dire.
    const known = new Set(lastYear.map((r) => r.establishmentId)).size === last.establishmentIds.length;
    const unlike = known ? unlikeDays(last.date, ref) : null;
    const comparable = known && !unlike;
    const partial = last.establishmentIds.length < establishmentIds.length;
    return {
      key: "ca-jour",
      label: last.date === addDaysIso(today, -1) ? "Ventes d'hier" : `Ventes du ${pastDay(last.date, today)}`,
      figure: last.figure,
      second: null,
      change: comparable ? tileChange(last.figure, dayFigure(lastYear, ref, meta)) : null,
      note: partial ? `${pluriel(last.establishmentIds.length, "restaurant")} sur ${establishmentIds.length}` : unlike,
      alert: false,
      href: `/finance/mon-argent?e=${e}&from=${last.date}&to=${last.date}`,
    };
  }
  return {
    key: "ca-jour",
    label: "Ventes d'hier",
    figure: dayFigure([], addDaysIso(today, -1), meta),
    second: null,
    change: null,
    note: "aucune vente reçue depuis 6 semaines",
    alert: true,
    href: money,
  };
}

/** Ventes pas encore toutes reçues : jusqu'à quand, ou pour combien de restaurants. */
function lateNote(lateOnes: ReturnType<typeof lateSales>, restaurants: number) {
  if (!lateOnes.length) return null;
  return restaurants === 1
    ? `ventes reçues jusqu'au ${frDate(lateOnes[0]!.until, "court")}`
    : `ventes en retard pour ${pluriel(lateOnes.length, "restaurant")} sur ${restaurants}`;
}

function youngText(young: number, restaurants: number) {
  if (!young) return null;
  return restaurants === 1
    ? "moins d'un an de ventes"
    : `moins d'un an de ventes pour ${pluriel(young, "restaurant")} sur ${restaurants}`;
}

function plannedTile(day: Forecast["days"][number], href: string): HomeTile {
  return {
    key: "prevu-jour",
    label: "Prévu aujourd'hui",
    figure: day.revenue,
    second: null,
    change: null,
    note: day.closed
      ? "fermé"
      : [
          // « Noël » ou « Marché de Noël » : la prévision en tient compte, la case dit pourquoi elle change (C08-155).
          dayOccasion(day.byEstablishment),
          day.reservedCovers ? pluriel(day.reservedCovers, "couvert réservé") : null,
          day.revenue.value === null && !day.reservedCovers ? "il faut un an de ventes" : null,
        ]
          .filter(Boolean)
          .join(", ") || null,
    alert: false,
    href,
  };
}

/** Fin de mois prévue : ventes reçues, puis prévision des jours qui restent. */
async function landingFigure(
  ctx: AccessContext,
  {
    establishmentIds,
    today,
    month,
    rows,
    forecast,
    closed,
  }: {
    establishmentIds: string[];
    today: string;
    month: Period;
    rows: Rows;
    forecast: Forecast;
    closed: Parameters<typeof monthLanding>[0]["closed"];
  },
  dbx: DB,
) {
  // Un restaurant sans aucune vente est à part, comme dans Prévisions : il effaçait la fin de mois des autres (C19-478).
  const from = new Map(
    establishmentIds
      .filter((id) => !forecast.leftOut.includes(id))
      .map((id) => {
        const received = rows
          .filter((r) => r.establishmentId === id && r.date >= month.from && r.date < today)
          .map((r) => r.date)
          .sort()
          .at(-1);
        return [id, received ? addDaysIso(received, 1) : month.from] as const;
      }),
  );
  // Ventes en retard : les jours terminés mais pas encore reçus ont aussi leur prévision.
  const waiting = [...from.values()].sort()[0]!;
  const notReceived =
    waiting < today
      ? (await calendarForecast(ctx, establishmentIds, { from: waiting, to: addDaysIso(today, -1) }, dbx, today)).days
      : [];
  const reached = monthLanding({
    month,
    from,
    actuals: rows,
    forecast: { days: [...notReceived, ...forecast.days], total: forecast.total },
    closed,
  });
  return forecast.leftOutNote ? { ...reached, warnings: [forecast.leftOutNote, ...reached.warnings] } : reached;
}

function landingTile(
  landing: Awaited<ReturnType<typeof landingFigure>>,
  goals: Parameters<typeof goalShare>[1],
  month: Period,
  href: { goal: string; forecast: string },
): HomeTile {
  const share = goalShare(landing.value, goals);
  return {
    key: "fin-mois",
    label: `Fin ${frDate(month.from, "mois")} (prévu)`,
    figure: landing,
    second: null,
    change: null,
    note:
      goals === null
        ? "pas d'objectif fixé"
        : share === null
          ? `objectif ${wholeEuros(goals)}`
          : `${share} % de l'objectif (${wholeEuros(goals)})`,
    alert: share !== null && toDecimal(share).lt(100),
    href: goals === null ? href.goal : href.forecast,
  };
}

export async function homeFigures(
  ctx: AccessContext,
  packs: readonly PackCode[],
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<HomeFigures | null> {
  if (!canSeeHomeFigures(ctx, packs) || !establishmentIds.length) return null;
  const period = closedDaysPeriod(today);
  const previous = comparisonPeriod(period, yearCompareMode(period))!;
  const month = monthOf(today);
  // Six semaines pour reconnaître les jours de fermeture, et tout le mois en cours.
  const recent: Period = { from: [addDaysIso(today, -43), month.from].sort()[0]!, to: today };
  const [cur, prev, rows, forecast, goalsOf, thresholds, first, noted] = await Promise.all([
    getOperatingResult(ctx, establishmentIds, period, dbx),
    getOperatingResult(ctx, establishmentIds, previous, dbx),
    dailyActuals(ctx, establishmentIds, recent, dbx),
    // Même calcul et même premier jour que la page Prévisions (fériés, vacances, événements) : les montants sont les mêmes.
    calendarForecast(ctx, establishmentIds, { from: today, to: month.to }, dbx, today),
    monthGoals(ctx, establishmentIds, month.from, dbx),
    laborAlertThresholds(ctx, establishmentIds, today, dbx),
    firstSalesUnchecked(ctx.organizationId, establishmentIds, dbx),
    enteredClosures(ctx, establishmentIds, recent, dbx, true),
  ]);
  const now = moneyCards(cur, NO_LOSS),
    before = moneyCards(prev, NO_LOSS);
  const e = establishmentIds.length === 1 ? establishmentIds[0]! : "all";
  const q = `e=${e}&from=${period.from}&to=${period.to}`;
  const money = `/finance/mon-argent?${q}`;
  const tiles: HomeTile[] = [];

  /* 1. Dernier jour reçu */
  const { lastSyncAt, computedAt, isDemo } = cur.revenueHt;
  const meta = { lastSyncAt, computedAt, isDemo };
  const last = lastSalesDay(rows, today, meta);
  tiles.push(await lastDayTile(ctx, last, { establishmentIds, today, e, money, meta }, dbx));

  /* 2 à 5. Le mois, jours terminés seulement */
  const revenue = card(now, "revenue").amount;
  const closed = new Map(establishmentIds.map((id) => [id, closedWeekdays(rows, id, today)] as const));
  const lateOnes = lateSales(rows, establishmentIds, period, closed, noted);
  const late = lateNote(lateOnes, establishmentIds.length);
  // Ouvert après le début de la période comparée : le total de l'an dernier est incomplet, la hausse serait fausse.
  const young = withoutLastYear(first, previous);
  const youngNote = youngText(young.length, establishmentIds.length);
  const alone = !!late || young.length > 0;
  const monthName = frDate(period.from, "mois");
  const notedDays = new Set(noted.map((c) => `${c.establishmentId}|${c.date}`));
  /** Fermeture notée tous les jours de la période, pour tous les restaurants affichés. */
  const shutAll = (p: Period) => {
    for (let d = p.from; d <= p.to; d = addDaysIso(d, 1))
      if (!establishmentIds.every((id) => notedDays.has(`${id}|${d}`))) return false;
    return true;
  };
  tiles.push({
    key: "ca-mois",
    label: `Ventes ${deMois(monthName)}`,
    figure: revenue,
    second: null,
    change: alone ? null : tileChange(revenue, card(before, "revenue").amount),
    // « Donnée manquante » tout seul se lisait comme une panne de caisse au retour des congés (C08-234).
    note: late ?? (revenue.value === null && shutAll(period) ? "fermé sur ces jours" : youngNote),
    alert: !!late,
    href: money,
  });
  // Factures d'achat pas encore toutes arrivées : résultat, achats et coûts principaux ne se comparent pas à l'an dernier.
  const gap = purchasesIncomplete(now, before);
  const profit = card(now, "profit");
  tiles.push({
    key: "resultat",
    label: "Résultat estimé",
    figure: profit.amount,
    second: profit.share,
    change: gap || alone ? null : tileChange(profit.amount, card(before, "profit").amount),
    // Un résultat calculé sans les salaires ou sans toutes les factures est trop beau : la tuile le dit.
    note: late ? "ventes incomplètes" : gap ? "factures d'achat incomplètes" : resultCaveat(cur),
    alert: !late && profit.amount.value !== null && Money.of(profit.amount.value).isNegative(),
    href: `/finance/resultat?${q}`,
  });

  const day = forecast.days.find((d) => d.date === today);
  if (day) tiles.push(plannedTile(day, `/finance/previsions?e=${e}`));

  const pay = card(now, "payroll");
  const limit = commonThreshold(establishmentIds, thresholds);
  const over = limit !== null && pay.share?.value != null && toDecimal(pay.share.value).gt(toDecimal(limit));
  const incomplete = late ? "ventes incomplètes" : gap ? "factures incomplètes" : null;
  // Une livraison de début de mois fait bondir la part des achats : l'objectif se juge après une semaine (C08-166).
  const costly =
    incomplete || period.to < addDaysIso(period.from, GOAL_AFTER_DAYS - 1)
      ? null
      : await purchaseCostOverGoal(ctx, establishmentIds, cur, period, dbx);
  tiles.push(
    ratioTile("salaires", "Masse salariale", pay, alone ? null : card(before, "payroll"), {
      href: `/finance/masse-salariale?${q}`,
      alert: over && !late,
      note: late
        ? "ventes incomplètes"
        : limit === null || pay.share?.value == null
          ? null
          : `seuil ${tileValue({ ...pay.share!, value: trim(limit) })}`,
    }),
    ratioTile("achats", "Achats", card(now, "purchases"), gap || alone ? null : card(before, "purchases"), {
      href: money,
      alert: costly !== null,
      note:
        incomplete ??
        (costly &&
          `${costly.label} ${tileValue(costly.actual)}, objectif ${tileValue({ ...costly.actual, value: trim(costly.target) })}`),
    }),
    primeTile(cur, gap || alone ? null : prev, money, incomplete),
  );

  const landing = await landingFigure(ctx, { establishmentIds, today, month, rows, forecast, closed }, dbx);
  const goals = goalsOf(forecast.leftOut);
  tiles.push(
    landingTile(landing, goals, month, {
      goal: `/finance/budget?e=${establishmentIds[0]}`,
      forecast: `/finance/previsions?e=${e}`,
    }),
  );

  const noSales = !last && revenue.value === null;
  // Des ventes existent mais elles se sont arrêtées : ce n'est pas un nouveau restaurant, l'accueil dit depuis quand.
  const lastSale = noSales && first.size ? await latestSale(ctx, [...first.keys()], dbx) : null;
  return { tiles, period, previous, monthName, noSales, lastSale, shut: shutAll({ from: today, to: today }) };
}

const trim = (pct: string) => toDecimal(pct, "seuil").toDecimalPlaces(1).toString();

/** Seuil de masse salariale commun aux restaurants affichés ; null s'il manque ou s'ils n'ont pas le même. */
function commonThreshold(ids: readonly string[], map: ReadonlyMap<string, { pct: string }>): string | null {
  const values = ids.map((id) => map.get(id)?.pct ?? null);
  const first = values[0] ?? null;
  return first !== null && values.every((v) => v !== null && toDecimal(v).equals(toDecimal(first))) ? first : null;
}

/** Un coût : la part des ventes en grand, le montant dessous, une baisse en vert. */
function ratioTile(
  key: HomeTile["key"],
  label: string,
  now: MoneyCard,
  before: MoneyCard | null,
  o: { href: string; alert?: boolean; note?: string | null },
): HomeTile {
  // Montant connu mais ventes absentes : la part est « manquante », le montant reste lisible.
  const share = now.share?.value != null;
  return {
    key,
    label,
    figure: share ? now.share! : now.amount,
    second: share ? now.amount : null,
    change: share && before?.share ? tileChange(now.share!, before.share, true) : null,
    note: o.note ?? null,
    alert: o.alert ?? false,
    href: o.href,
  };
}

const has = (r: OperatingResult, category: string) => r.chargesByCategory.some((c) => c.category === category);

/** Ce qui manque au résultat estimé, en quelques mots ; null s'il est complet. */
function resultCaveat(cur: OperatingResult): string | null {
  if (cur.operatingResult.value === null) return null;
  const purchases = has(cur, "food") || has(cur, "beverage"),
    payroll = has(cur, "payroll");
  if (!purchases && !payroll) return "sans achats ni salaires";
  if (!payroll) return "sans les salaires";
  return purchases ? null : "sans les achats";
}

/** Part des achats anormalement basse face à l'an dernier (même règle que « Mon argent », C-02). */
function purchasesIncomplete(now: readonly MoneyCard[], before: readonly MoneyCard[]): boolean {
  const pair = (cards: readonly MoneyCard[]) => ({
    purchasesHt: card(cards, "purchases").amount.value,
    revenueHt: card(cards, "revenue").amount.value,
  });
  return purchasesGap(pair(now), pair(before)) !== null;
}

/** Coûts principaux (« prime cost ») : achats alimentaires et boissons + masse salariale, en part des ventes. */
function primeTile(
  cur: OperatingResult,
  prev: OperatingResult | null,
  href: string,
  incomplete: string | null,
): HomeTile {
  const figure: Figure = cur.primeCostRatio;
  return {
    key: "prime",
    label: "Coûts principaux",
    figure,
    second: null,
    change: tileChange(figure, prev?.primeCostRatio ?? null, true),
    note:
      figure.value === null && cur.revenueHt.value !== null && !Money.of(cur.revenueHt.value).amount.gt(0)
        ? "pas de ventes à comparer"
        : figure.value !== null && incomplete
          ? // Même remarque que ses deux parts, Masse salariale et Achats (C08-167).
            incomplete
          : figure.value === null || (has(cur, "payroll") && (has(cur, "food") || has(cur, "beverage")))
            ? "achats + salaires"
            : has(cur, "payroll")
              ? "salaires seulement"
              : "achats seulement",
    alert: false,
    href,
  };
}

/** Dernier jour de vente connu, tous restaurants demandés confondus. */
async function latestSale(ctx: AccessContext, ids: string[], dbx: DB): Promise<string | null> {
  const S = schema.salesEntries;
  const [row] = await dbx
    .select({ last: max(S.businessDate) })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.establishmentId, ids)));
  return row?.last ? String(row.last) : null;
}

/** Objectif de CA HT du mois, additionné ; null si un seul des restaurants n'en a pas (une somme partielle tromperait). */
async function monthGoals(ctx: AccessContext, ids: string[], month: string, dbx: DB) {
  const B = schema.monthlyBudgets;
  const rows = await dbx
    .select({ id: B.establishmentId, revenueHt: B.revenueHt })
    .from(B)
    .where(and(eq(B.organizationId, ctx.organizationId), inArray(B.establishmentId, ids), eq(B.month, month)));
  // `sauf` : restaurants mis à part de la prévision, à ôter aussi de l'objectif qu'on lui compare (C19-484).
  return (sauf: readonly string[] = []): string | null => {
    const wanted = ids.filter((id) => !sauf.includes(id));
    const known = rows.filter((r) => r.revenueHt !== null && wanted.includes(r.id));
    return wanted.length && known.length === wanted.length
      ? Money.sum(known.map((r) => Money.of(r.revenueHt!))).toFixed()
      : null;
  };
}
