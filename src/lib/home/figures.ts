/**
 * Chiffres clés de l'accueil (audit 360° du 23/12/2026, chantier 08) : comprendre la situation du restaurant en moins de
 * 10 secondes. Règles pures, sans base : chaque tuile part d'un `Figure` (source, formule, période, statut, fiabilité) calculé
 * par le module Finance. Une donnée absente reste « Donnée manquante », jamais 0. Estimation de gestion, jamais un résultat
 * comptable (Pennylane reste la comptabilité officielle).
 */
import {
  D,
  Money,
  figureChange,
  formatEUR,
  toDecimal,
  weakestStatus,
  weekdayOf,
  type DailyActual,
  type Figure,
  type Period,
} from "@/lib/finance";
import { notableDatesOn, publicHolidayOn } from "@/lib/forecast/calendar";
import { pageAt } from "@/lib/home/briefing";
import { deMois, frDate } from "@/lib/home/dates";
import { addDaysIso } from "@/lib/reports/period";
import { accord, pluriel } from "@/lib/format/pluriel";
import type { HomeTileKey } from "@/lib/home/prefs";

export type Tone = "good" | "bad" | "neutral";

export interface HomeTile {
  key: HomeTileKey;
  label: string;
  /** Le chiffre affiché en grand. */
  figure: Figure;
  /** Le même chiffre dans l'autre unité (« 12 400 € » sous « 31,2 % »), null s'il n'y en a pas. */
  second: Figure | null;
  /** Évolution face à la même période un an avant, null si l'une des deux valeurs manque. */
  change: { text: string; tone: Tone; direction: "up" | "down" | "flat" } | null;
  /** Une phrase courte sous le chiffre. */
  note: string | null;
  alert: boolean;
  href: string;
}

/**
 * Ce que dit chaque case, en une phrase de tous les jours (C08-151). La formule exacte, la source et la fiabilité restent
 * dans « Voir le calcul exact » : personne n'a besoin de lire « Σ montant HT » pour comprendre son chiffre.
 */
export const TILE_MEANING: Record<HomeTileKey, string> = {
  "ca-jour": "Tout ce que la caisse a vendu ce jour-là, sans la TVA.",
  "ca-mois":
    "Toutes vos ventes depuis le 1er du mois, sans la TVA. Aujourd'hui n'est pas compté : la journée n'est pas finie.",
  resultat: "Vos ventes, moins vos achats, vos salaires et vos autres frais connus sur les mêmes jours.",
  "prevu-jour":
    "Ce que vous vendiez le même jour de la semaine à la même période l'an dernier, ajusté des jours fériés, des vacances et de vos événements.",
  salaires: "La part de vos ventes qui paie l'équipe, cotisations comprises.",
  achats: "La part de vos ventes qui paie la nourriture et les boissons.",
  prime: "La part de vos ventes qui paie la nourriture, les boissons et l'équipe réunies.",
  "fin-mois": "Vos ventes déjà reçues ce mois-ci, plus ce qui est prévu pour chaque jour restant.",
};

/**
 * Ce qui rend la journée différente, sous « Prévu aujourd'hui » : le jour férié d'abord, sinon l'événement noté dans les
 * Prévisions s'il concerne tous les restaurants affichés. Les vacances scolaires durent des semaines : elles ne sont pas dites.
 */
export function dayOccasion(
  places: readonly { context: { publicHoliday: string | null; events: readonly { label: string }[] } }[],
): string | null {
  const holiday = places.map((p) => p.context.publicHoliday).find(Boolean);
  if (holiday) return holiday;
  const event = places[0]?.context.events
    .map((e) => e.label.trim())
    .find((l) => l && places.every((p) => p.context.events.some((e) => e.label.trim() === l)));
  return !event ? null : event.length > 40 ? `${event.slice(0, 39).trimEnd()}…` : event;
}

/** « 48 231 € » : arrondi à l'euro pour une lecture en un coup d'œil ; le montant exact reste dans le détail. */
export function wholeEuros(value: string): string {
  const v = toDecimal(value, "montant").toDecimalPlaces(0, D.ROUND_HALF_UP);
  return formatEUR(Money.of(v.isZero() ? "0" : v.toFixed(0))).replace(",00", "");
}

export const MISSING = "Donnée manquante";

/** Valeur courte d'une tuile. */
export function tileValue(f: Figure): string {
  if (f.value === null) return MISSING;
  if (f.unit === "EUR") return wholeEuros(f.value);
  if (f.unit === "percent")
    return `${toDecimal(f.value, f.label)
      .toDecimalPlaces(1, D.ROUND_HALF_UP)
      .toFixed(1)
      .replace(/\B(?=(\d{3})+\.)/g, " ")
      .replace(".", ",")
      .replace("-", "−")} %`;
  return f.value;
}

/** Évolution d'une tuile : une hausse de coût est une mauvaise nouvelle. */
export function tileChange(cur: Figure, prev: Figure | null, lowerIsBetter = false): HomeTile["change"] {
  if (!prev) return null;
  const c = figureChange(cur, prev);
  if (c.direction === null || c.text === null) return null;
  // Perte l'an dernier : « +120 % » n'a pas de sens, l'écart en euros si.
  const text =
    cur.unit === "EUR" && toDecimal(prev.value!, prev.label).isNegative()
      ? signedEuros(cur.value!, prev.value!)
      : c.text;
  const good = lowerIsBetter ? "down" : "up";
  return {
    text: text.replace(/^-/, "−"),
    direction: c.direction,
    tone: c.direction === "flat" ? "neutral" : c.direction === good ? "good" : "bad",
  };
}

function signedEuros(cur: string, prev: string): string {
  const diff = Money.of(cur).sub(Money.of(prev));
  return `${diff.isNegative() || diff.isZero() ? "" : "+"}${wholeEuros(diff.toFixed())}`;
}

/* ───────────── Dernier jour de vente reçu ───────────── */

export interface LastDay {
  date: string;
  /** Restaurants qui ont des ventes ce jour-là. */
  establishmentIds: string[];
  figure: Figure;
}

/** Le dernier jour CLOS (avant aujourd'hui) avec des ventes ; null si aucune vente sur la fenêtre lue. */
export function lastSalesDay(
  rows: readonly DailyActual[],
  today: string,
  meta: { computedAt: string; lastSyncAt: string | null; isDemo: boolean },
): LastDay | null {
  const date = rows
    .map((r) => r.date)
    .filter((d) => d < today)
    .sort()
    .at(-1);
  if (!date) return null;
  const on = rows.filter((r) => r.date === date);
  return {
    date,
    establishmentIds: [...new Set(on.map((r) => r.establishmentId))],
    figure: dayFigure(on, date, meta),
  };
}

/** Jours où un restaurant ne vend pas comme un jour ordinaire, en plus des jours fériés. */
const SPECIAL = new Set(["Saint-Valentin", "Pâques", "Fête des mères", "Réveillon de Noël", "Réveillon du Nouvel An"]);
const specialDay = (d: string) => publicHolidayOn(d) ?? notableDatesOn(d).find((x) => SPECIAL.has(x)) ?? null;

/**
 * Le même jour de semaine un an avant tombe parfois sur une fête : le jeudi 24 décembre 2026 se compare au jeudi 25 décembre
 * 2025. L'évolution n'aurait pas de sens ; rend le motif à afficher à sa place, ou null si les deux jours se comparent.
 */
export function unlikeDays(day: string, lastYear: string): string | null {
  const now = specialDay(day),
    before = specialDay(lastYear);
  return now === before ? null : now ? `${now}, sans comparaison` : `${before} l'an dernier`;
}

/** CA HT d'un jour, pour les restaurants donnés (null si aucun n'a de vente ce jour-là). */
export function dayFigure(
  rows: readonly DailyActual[],
  date: string,
  meta: { computedAt: string; lastSyncAt: string | null; isDemo: boolean },
): Figure {
  const on = rows.filter((r) => r.date === date);
  return {
    key: "home_day_revenue_ht",
    label: "Ventes du dernier jour reçu",
    value: on.length ? Money.sum(on.map((r) => Money.of(r.amountHt))).toFixed() : null,
    unit: "EUR",
    status: on.length ? weakestStatus(on.map((r) => r.status)) : "missing",
    reliability: on.length ? "high" : "none",
    formula: "Σ montant HT des ventes du dernier jour terminé reçu de la caisse",
    sources: ["Ventes de caisse importées"],
    period: { from: date, to: date },
    lastSyncAt: meta.lastSyncAt,
    computedAt: meta.computedAt,
    validation: "not_validated",
    evidence: [],
    warnings: on.length ? [] : ["Aucune vente reçue ce jour-là."],
    isDemo: meta.isDemo,
  };
}

/* ───────────── Fin de mois prévue ───────────── */

/** Semaines sans aucune vente un même jour (le lundi, par exemple) pour y voir le jour de fermeture du restaurant. */
export const CLOSED_WEEKDAY_WEEKS = 6;

/**
 * Jour de fermeture habituel : le restaurant a vendu chacune des 6 dernières semaines, mais jamais ce jour de la semaine, ou
 * une seule fois (C19-152 : le dimanche ouvert avant Noël faisait attendre des ventes tous les dimanches suivants).
 * Sans cette règle, un restaurant fermé le dimanche n'avait jamais de total de fin de mois (prévision « manquante »).
 */
export function closedWeekdays(
  rows: readonly DailyActual[],
  establishmentId: string,
  before: string,
): ReadonlySet<number> {
  const mine = new Set(rows.filter((r) => r.establishmentId === establishmentId).map((r) => r.date));
  const weeks = Array.from({ length: CLOSED_WEEKDAY_WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => addDaysIso(before, -(w * 7 + d + 1))),
  );
  if (!weeks.every((days) => days.some((d) => mine.has(d)))) return new Set();
  const sold = weeks
    .flat()
    .filter((d) => mine.has(d))
    .map(weekdayOf);
  return new Set([0, 1, 2, 3, 4, 5, 6].filter((d) => sold.filter((x) => x === d).length <= 1));
}

/**
 * Restaurants dont les ventes n'arrivent pas jusqu'à la fin de la période (jours habituels de fermeture mis à part), avec
 * leur dernier jour reçu. Un mois incomplet face à un mois entier annoncerait une fausse baisse, une fausse perte et une
 * masse salariale trop haute : l'accueil le dit au lieu de comparer. Un restaurant sans aucune vente lue n'est pas compté.
 * Un jour de fermeture noté (`noted`) ou un jour férié sans vente n'est pas un retard : le lendemain de Noël, un restaurant
 * fermé le 25 ne voit pas « chiffres incomplets ». Si la caisse est vraiment en retard, le jour ouvré suivant le montre.
 */
export function lateSales(
  rows: readonly DailyActual[],
  establishmentIds: readonly string[],
  period: Period,
  closed: ReadonlyMap<string, ReadonlySet<number>>,
  noted: readonly { establishmentId: string; date: string }[] = [],
): { id: string; until: string }[] {
  const off = new Set(noted.map((c) => `${c.establishmentId}|${c.date}`));
  return establishmentIds.flatMap((id) => {
    const until = rows
      .filter((r) => r.establishmentId === id && r.date <= period.to)
      .map((r) => r.date)
      .sort()
      .at(-1);
    if (!until) return [];
    for (let d = addDaysIso(until, 1); d <= period.to; d = addDaysIso(d, 1))
      if (!closed.get(id)?.has(weekdayOf(d)) && !off.has(`${id}|${d}`) && !publicHolidayOn(d)) return [{ id, until }];
    return [];
  });
}

/**
 * Restaurants dont les ventes commencent après la première semaine de la période comparée (ouverture, ou caisse reliée plus
 * tard) : l'an dernier est incomplet, « +300 % » serait faux. Une semaine de marge couvre les jours de fermeture.
 */
export const withoutLastYear = (firstSales: ReadonlyMap<string, string>, previous: Period): string[] =>
  [...firstSales].filter(([, first]) => first > addDaysIso(previous.from, 6)).map(([id]) => id);

/**
 * CA HT prévu à la fin du mois = ventes reçues depuis le 1er + prévision des jours restants, restaurant par restaurant. Un
 * jour habituel de fermeture compte zéro ; un autre jour sans prévision possible rend le total « manquant ».
 */
export function monthLanding(input: {
  month: Period;
  /** Premier jour prévu, par restaurant (lendemain des dernières ventes reçues, aujourd'hui au plus tard). */
  from: ReadonlyMap<string, string>;
  actuals: readonly DailyActual[];
  forecast: {
    days: readonly { date: string; byEstablishment: readonly { establishmentId: string; central: string | null }[] }[];
    total: Figure;
  };
  closed: ReadonlyMap<string, ReadonlySet<number>>;
}): Figure {
  const { month, from, actuals, forecast, closed } = input;
  let total = Money.zero();
  let missing = 0,
    closedDays = 0;
  for (const [id, start] of from) {
    for (const a of actuals)
      if (a.establishmentId === id && a.date >= month.from && a.date < start) total = total.add(Money.of(a.amountHt));
    for (const day of forecast.days) {
      if (day.date < start || day.date > month.to) continue;
      const one = day.byEstablishment.find((x) => x.establishmentId === id);
      const planned = one?.central == null ? null : Money.of(one.central);
      // Les Prévisions rendent zéro (et non plus « manquant ») pour un jour habituel de fermeture : il reste signalé.
      if (closed.get(id)?.has(weekdayOf(day.date)) && (!planned || planned.isZero())) closedDays++;
      else if (planned) total = total.add(planned);
      else missing++;
    }
  }
  const known = missing === 0 && from.size > 0;
  const { reliability, lastSyncAt, computedAt, isDemo } = forecast.total;
  return {
    key: "home_month_landing_ht",
    label: "CA HT prévu à la fin du mois",
    value: known ? total.round().toFixed() : null,
    unit: "EUR",
    status: known ? "forecast" : "missing",
    reliability: known ? (reliability === "none" ? "low" : reliability) : "none",
    formula: "Ventes reçues depuis le 1er du mois + prévision de chaque jour restant (page Prévisions)",
    sources: ["Ventes de caisse importées", "Prévisions ALTAIR"],
    period: month,
    lastSyncAt,
    computedAt,
    validation: "not_applicable",
    evidence: [],
    warnings: [
      ...(known
        ? []
        : [
            `${pluriel(missing, "jour")} sans prévision possible : il faut les ventes de l'an dernier à la même période.`,
          ]),
      ...(closedDays
        ? [`${pluriel(closedDays, "jour")} de fermeture habituelle ${accord(closedDays, "compté")} à zéro.`]
        : []),
      "Prévision : ce n'est pas un chiffre constaté.",
    ],
    isDemo,
  };
}

/** Part atteinte de l'objectif, en % entier (chaîne) ; null sans objectif ou sans valeur. */
export function goalShare(value: string | null, goal: string | null): string | null {
  if (value === null || goal === null) return null;
  const g = toDecimal(goal, "objectif");
  if (g.isZero() || g.isNegative()) return null;
  // Plus de remboursements que de ventes : « 0 % », jamais « -1 % de l'objectif ».
  return D.max(0, toDecimal(value, "valeur").div(g).times(100).toDecimalPlaces(0, D.ROUND_HALF_UP)).toFixed(0);
}

/* ───────────── « En bref » ───────────── */

export interface BriefLine {
  key: string;
  text: string;
  tone: "danger" | "warning" | "good" | "neutral";
  href: string;
}

/** Lignes de « En bref » au plus. */
const BRIEF_MAX = 3;

/** « Aucune vente reçue depuis le 23 décembre 2026 » : la caisse a déjà envoyé des ventes, puis plus rien. */
export const salesStoppedSince = (lastSale: string) => `Aucune vente reçue depuis le ${frDate(lastSale, "complet")}`;

export interface BriefInput {
  /** Tâches urgentes de l'accueil et la première d'entre elles. */
  urgent: { count: number; first: string | null };
  /** À finir avant ce soir : dit seulement quand rien n'est urgent (C08-267). */
  tonight?: { count: number; first: string | null; hour: string | null };
  /** Équipe et livraisons du jour. */
  openShifts: number;
  /** Personnes prévues aujourd'hui mais absentes. */
  away: number;
  /** Restaurant à ouvrir pour chacun, quand la personne en a plusieurs. */
  openAt?: string;
  awayAt?: string;
  lateDeliveries: number;
  tiles: readonly HomeTile[];
  monthName: string;
  /** Dernier jour de vente reçu quand plus rien n'arrive (voir `HomeFigures.lastSale`). */
  lastSale?: string | null;
}

/**
 * Résumé de la situation en 3 lignes au plus, du plus grave au plus utile. Règles fixes : aucune phrase n'est rédigée par
 * une IA, chaque ligne reprend un chiffre ou un compte affiché plus bas et mène à la page qui le détaille.
 */
export function homeBrief(i: BriefInput): BriefLine[] {
  const out: BriefLine[] = [];
  const tile = (k: HomeTileKey) => i.tiles.find((t) => t.key === k);
  if (i.urgent.count)
    out.push({
      key: "urgent",
      tone: "danger",
      href: "#a-faire",
      text:
        i.urgent.count > 1
          ? `${i.urgent.count} tâches urgentes, d'abord « ${i.urgent.first} ».`
          : `Une tâche urgente : « ${i.urgent.first} ».`,
    });
  else if (i.tonight?.count)
    out.push({
      key: "ce-soir",
      tone: "warning",
      href: "#a-faire",
      text: `${i.tonight.count > 1 ? `${i.tonight.count} tâches` : "Une tâche"} à finir avant ce soir${i.tonight.count > 1 ? ", d'abord" : " :"} « ${i.tonight.first} »${i.tonight.hour ? `, avant ${i.tonight.hour}` : ""}.`,
    });
  const month = tile("ca-mois");
  if (i.lastSale)
    out.push({
      key: "ventes-arret",
      tone: "warning",
      href: tile("ca-jour")?.href ?? "/finance/mon-argent",
      text: `${salesStoppedSince(i.lastSale)}.`,
    });
  // Ventes en retard : le résultat et les parts du mois sont faussés, c'est la première chose à savoir.
  if (month?.alert && month.note)
    out.push({
      key: "ventes-retard",
      tone: "warning",
      href: month.href,
      text: `Chiffres du mois incomplets : ${month.note.replace(/\.$/, "")}.`,
    });
  const result = tile("resultat");
  if (result?.alert && result.figure.value !== null)
    out.push({
      key: "perte",
      tone: "danger",
      href: result.href,
      text: `Perte estimée de ${wholeEuros(Money.of(result.figure.value).negate().toFixed())} en ${i.monthName}.`,
    });
  const pay = tile("salaires");
  if (pay?.alert && pay.figure.value !== null)
    out.push({
      key: "salaires",
      tone: "warning",
      href: pay.href,
      text: `Masse salariale à ${tileValue(pay.figure)} des ventes, au-dessus de votre seuil.`,
    });
  const buys = tile("achats");
  if (buys?.alert && buys.note)
    out.push({
      key: "achats",
      tone: "warning",
      href: buys.href,
      text: `Achats au-dessus de votre objectif : ${buys.note}.`,
    });
  if (i.away)
    out.push({
      key: "absents",
      tone: "warning",
      href: pageAt("/planning", i.awayAt),
      text: `${pluriel(i.away, "personne")} au planning d'aujourd'hui ${i.away > 1 ? "sont absentes" : "est absente"}.`,
    });
  if (i.openShifts)
    out.push({
      key: "equipe",
      tone: "warning",
      href: pageAt("/planning", i.openAt),
      text: `${pluriel(i.openShifts, "shift")} à pourvoir aujourd'hui.`,
    });
  if (i.lateDeliveries)
    out.push({
      key: "livraisons",
      tone: "warning",
      href: "/achats/receptions",
      text: `${pluriel(i.lateDeliveries, "livraison")} en retard.`,
    });
  if (month?.change && month.figure.value !== null)
    out.push({
      key: "ventes",
      tone: month.change.tone === "bad" ? "warning" : month.change.tone === "good" ? "good" : "neutral",
      href: month.href,
      text:
        month.change.direction === "flat"
          ? `Ventes ${deMois(i.monthName)} au même niveau que l'an dernier.`
          : `Ventes ${deMois(i.monthName)} en ${month.change.direction === "up" ? "hausse" : "baisse"} sur l'an dernier (${month.change.text}).`,
    });
  // Un résultat incomplet (salaires ou factures manquants) n'est jamais annoncé comme une bonne nouvelle.
  if (result?.figure.value != null && !result.note && !Money.of(result.figure.value).isNegative())
    out.push({
      key: "resultat",
      tone: "good",
      href: result.href,
      text: `Résultat estimé positif en ${i.monthName} : ${wholeEuros(result.figure.value)}.`,
    });
  return out.slice(0, BRIEF_MAX);
}

/**
 * Lignes de « En bref » à réserver pendant le calcul des chiffres : celles déjà connues, plus deux tirées des chiffres
 * (ventes et résultat du mois), trois au plus. La suite de l'accueil ne descend pas quand elles arrivent.
 */
export const expectedBriefLines = (
  known: Pick<BriefInput, "urgent" | "tonight" | "openShifts" | "away" | "lateDeliveries">,
) => Math.min(BRIEF_MAX, homeBrief({ ...known, tiles: [], monthName: "" }).length + 2);

/** Les jours comparés, dits en clair : IA.LTAIR compare les mêmes dates et donnait un autre pourcentage (contre-audit CA08-01). */
export const comparedDays = (f: { period: { from: string }; previous: { from: string } }): string =>
  f.period.from.slice(5) === f.previous.from.slice(5)
    ? "comparé aux mêmes dates l'an dernier"
    : "comparé aux mêmes jours de la semaine l'an dernier";
