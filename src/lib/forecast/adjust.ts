/**
 * Prévision corrigée par le calendrier (FIN-FORECAST-005) : jours fériés, vacances scolaires et événements.
 *
 * La prévision de base (FIN-FORECAST-001) prend le même jour de semaine un an avant et les 3 semaines autour. Elle se
 * trompe quand le jour prévu et ses jours de référence n'ont pas le même « type » (un 14 juillet comparé à des mardis
 * ordinaires, une semaine de vacances comparée à des semaines de classe).
 *
 * - Effet mesuré d'un type de jour (férié, vacances) = moyenne, sur l'historique de l'établissement, du rapport
 *   CA HT du jour ÷ moyenne des mêmes jours de semaine « normaux » (ni fériés ni vacances) des 4 semaines avant et après.
 *   Mesuré seulement avec assez d'exemples (MIN_SAMPLES) ; sinon l'effet est inconnu et rien n'est corrigé.
 * - Coefficient d'un jour prévu = effet de son type ÷ moyenne des effets des jours de référence utilisés.
 * - Événement saisi avec un effet attendu (en %) : multiplie le CA prévu ; sans effet chiffré, il est seulement signalé.
 * - Le plancher des réservations reste appliqué après la correction.
 *
 * Tout en décimal, aucune valeur inventée : un établissement sans prévision de base reste « Donnée manquante ».
 */
import { D, toDecimal } from "@/lib/finance/decimal";
import { Money } from "@/lib/finance/money";
import type { Figure, Reliability } from "@/lib/finance/data-status";
import { FORECAST_DISCLAIMER, type DailyActual, type RevenueForecast } from "@/lib/finance/forecast";
import {
  dayContext,
  dayKind,
  dayKindOn,
  publishedSchoolHolidays,
  type CalendarEvent,
  type DayContext,
  type DayKind,
  type SchoolZone,
} from "./calendar";

export const MIN_SAMPLES: Record<"ferie" | "vacances", number> = { ferie: 2, vacances: 5 };
/** Bornes de sécurité d'un effet mesuré (un jour exceptionnel isolé ne doit pas tout fausser). */
const EFFECT_MIN = new D("0.3"),
  EFFECT_MAX = new D("3");

export interface MeasuredEffect {
  factor: string | null;
  samples: number;
}
export interface EstablishmentEffects {
  establishmentId: string;
  zone: SchoolZone | null;
  ferie: MeasuredEffect;
  vacances: MeasuredEffect;
}

const plus = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Effets déjà mesurés sur un historique figé, tant que le calendrier officiel est le même (C10-095). */
const measured = new WeakMap<object, { calendar: object; effects: Map<string, EstablishmentEffects> }>();
function effectsOf(id: string, zone: SchoolZone | null, history: readonly DailyActual[]): EstablishmentEffects {
  if (!Object.isFrozen(history)) return measureEffects(id, zone, history);
  const calendar = publishedSchoolHolidays();
  let kept = measured.get(history);
  if (kept?.calendar !== calendar) measured.set(history, (kept = { calendar, effects: new Map() }));
  const key = `${id}|${zone ?? ""}`;
  let e = kept.effects.get(key);
  if (!e) kept.effects.set(key, (e = measureEffects(id, zone, history)));
  return e;
}

/** Effets mesurés sur l'historique d'un établissement (jours avec CA connu). */
export function measureEffects(
  establishmentId: string,
  zone: SchoolZone | null,
  history: readonly DailyActual[],
): EstablishmentEffects {
  const mine = history.filter((h) => h.establishmentId === establishmentId);
  const byDate = new Map(mine.map((h) => [h.date, h.amountHt]));
  const kindOf = (date: string) => dayKindOn(date, zone);
  const ratios: Record<"ferie" | "vacances", D[]> = { ferie: [], vacances: [] };
  for (const h of mine) {
    const k = kindOf(h.date);
    if (k !== "ferie" && k !== "vacances") continue;
    const peers: D[] = [];
    for (let w = -4; w <= 4; w++) {
      if (w === 0) continue;
      const p = plus(h.date, 7 * w);
      const v = byDate.get(p);
      if (v !== undefined && kindOf(p) === "normal") peers.push(toDecimal(v, "CA HT"));
    }
    if (peers.length < 2) continue;
    const base = peers.reduce((a, x) => a.plus(x), new D(0)).div(peers.length);
    if (base.lte(0)) continue;
    ratios[k].push(toDecimal(byDate.get(h.date)!, "CA HT").div(base));
  }
  const effect = (k: "ferie" | "vacances"): MeasuredEffect => {
    const r = ratios[k];
    if (r.length < MIN_SAMPLES[k]) return { factor: null, samples: r.length };
    const mean = r.reduce((a, x) => a.plus(x), new D(0)).div(r.length);
    return {
      factor: D.min(D.max(mean, EFFECT_MIN), EFFECT_MAX).toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(4),
      samples: r.length,
    };
  };
  return { establishmentId, zone, ferie: effect("ferie"), vacances: effect("vacances") };
}

const factorOf = (k: DayKind, e: EstablishmentEffects): D | null => {
  if (k === "normal") return new D(1);
  if (k === "ferie") return e.ferie.factor === null ? null : new D(e.ferie.factor);
  if (k === "vacances") return e.vacances.factor === null ? null : new D(e.vacances.factor);
  return null;
};

export interface AdjustedDayEstablishment {
  establishmentId: string;
  context: DayContext;
  sampleSize: number;
  closed: boolean;
  closedByHabit: boolean;
  drivenByReservations: boolean;
  /** Coefficient appliqué (calendrier × événements), chaîne décimale ; "1.0000" = aucune correction. */
  factor: string;
  base: string | null;
  central: string | null;
  low: string | null;
  high: string | null;
  notes: string[];
}

export interface AdjustedDay {
  date: string;
  weekday: string;
  base: Figure;
  revenue: Figure;
  low: string | null;
  high: string | null;
  reservedCovers: number;
  closed: boolean;
  drivenByReservations: boolean;
  /** Libellés à afficher (férié, vacances, événements) pour l'ensemble des établissements. */
  labels: string[];
  adjusted: boolean;
  byEstablishment: AdjustedDayEstablishment[];
}

export interface AdjustedForecast {
  period: RevenueForecast["period"];
  days: AdjustedDay[];
  total: Figure;
  totalLow: string | null;
  totalHigh: string | null;
  knownDays: number;
  knownTotal: string | null;
  reservedCovers: number;
  effects: EstablishmentEffects[];
}

export interface AdjustInput {
  forecast: RevenueForecast;
  /** Historique large (au moins 13 mois) pour mesurer les effets. */
  history: readonly DailyActual[];
  zones: Record<string, SchoolZone | null>;
  events: readonly CalendarEvent[];
}

const r2 = (x: D) => Money.of(x).round().toFixed();
const pctText = (f: D) => {
  const p = f.minus(1).times(100).toDecimalPlaces(0, D.ROUND_HALF_UP);
  return `${p.gte(0) ? "+" : "−"}${p.abs().toFixed(0)} %`;
};

export function adjustForecast(input: AdjustInput): AdjustedForecast {
  const { forecast } = input;
  const effects = Object.keys(input.zones).map((id) => effectsOf(id, input.zones[id] ?? null, input.history));
  const effectOf = new Map(effects.map((e) => [e.establishmentId, e]));
  // Jours vendus de chaque établissement, rangés une fois pour tous les jours prévus.
  const soldOn = new Map<string, Set<string>>();
  for (const h of input.history) {
    const dates = soldOn.get(h.establishmentId);
    if (dates) dates.add(h.date);
    else soldOn.set(h.establishmentId, new Set([h.date]));
  }

  const days: AdjustedDay[] = forecast.days.map((d) => {
    const per: AdjustedDayEstablishment[] = d.byEstablishment.map((p) => {
      const zone = input.zones[p.establishmentId] ?? null;
      const eff = effectOf.get(p.establishmentId) ?? effectsOf(p.establishmentId, zone, input.history);
      const ctx = dayContext(d.date, zone, input.events, p.establishmentId);
      const notes: string[] = [];
      if (p.central === null || p.closed) {
        return {
          establishmentId: p.establishmentId,
          context: ctx,
          sampleSize: p.sampleSize,
          closed: p.closed,
          closedByHabit: p.closedByHabit,
          drivenByReservations: false,
          factor: "1.0000",
          base: p.central,
          central: p.central,
          low: p.low,
          high: p.high,
          notes,
        };
      }
      let factor = new D(1);
      const kind = dayKind(ctx);
      const target = factorOf(kind, eff);
      // Jours de référence réellement utilisés (ceux qui ont des ventes) et leur effet moyen.
      const histDates = soldOn.get(p.establishmentId);
      const refKinds = p.referenceDates.filter((r) => histDates?.has(r)).map((r) => dayKindOn(r, zone));
      const refFactors = refKinds.map((k) => factorOf(k, eff));
      if (target === null) {
        if (kind === "ferie")
          notes.push(
            `${ctx.publicHoliday} : effet des jours fériés pas encore mesurable (moins de ${MIN_SAMPLES.ferie} fériés dans l'historique).`,
          );
        else if (kind === "vacances")
          notes.push(
            `${ctx.schoolHoliday} : effet des vacances pas encore mesurable (moins de ${MIN_SAMPLES.vacances} jours de vacances comparables dans l'historique).`,
          );
        else if (kind === "inconnu")
          notes.push(
            zone
              ? "Vacances scolaires inconnues pour cette date (calendrier officiel non chargé)."
              : "Zone scolaire inconnue : renseignez le code postal de l'établissement.",
          );
      } else if (refFactors.length && refFactors.every((f) => f !== null)) {
        const refMean = (refFactors as D[]).reduce((a, x) => a.plus(x), new D(0)).div(refFactors.length);
        if (refMean.gt(0)) {
          const c = target.div(refMean);
          if (!c.minus(1).abs().lt("0.005")) {
            factor = factor.times(c);
            const why =
              kind === "ferie"
                ? `${ctx.publicHoliday} (férié)`
                : kind === "vacances"
                  ? ctx.schoolHoliday!
                  : "jour de classe ordinaire";
            notes.push(
              `${why} : ${pctText(c)} par rapport aux jours de référence (effet mesuré sur votre historique).`,
            );
          }
        }
      } else if (kind !== "normal" || refKinds.some((k) => k !== "normal")) {
        notes.push(
          "Jours de référence de types différents (férié ou vacances) dont l'effet n'est pas encore mesurable : aucune correction.",
        );
      }
      for (const ev of ctx.events) {
        if (ev.impactPct === null) {
          notes.push(`${ev.label} : événement signalé, effet non chiffré.`);
          continue;
        }
        const f = new D(1).plus(toDecimal(ev.impactPct, "Effet de l'événement").div(100));
        factor = factor.times(D.max(f, 0));
        notes.push(`${ev.label} : ${pctText(f)} (effet saisi).`);
      }
      const reserved = p.reservedRevenueHt === null ? null : new D(p.reservedRevenueHt);
      let driven = false;
      // La correction porte sur l'activité habituelle : des couverts déjà réservés ne sont pas multipliés par l'effet.
      const from = p.habitual ?? { central: p.central, low: p.low!, high: p.high! };
      let central = new D(from.central).times(factor);
      let low = new D(from.low).times(factor);
      let high = new D(from.high).times(factor);
      if (reserved !== null) {
        if (reserved.gt(central)) {
          central = reserved;
          driven = true;
          notes.push("Les couverts réservés dépassent la prévision corrigée : la prévision suit les réservations.");
        }
        low = D.max(low, reserved);
        high = D.max(high, central);
      }
      return {
        establishmentId: p.establishmentId,
        context: ctx,
        sampleSize: p.sampleSize,
        closed: false,
        closedByHabit: false,
        drivenByReservations: driven,
        factor: factor.toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(4),
        base: p.central,
        central: r2(central),
        low: r2(low),
        high: r2(high),
        notes,
      };
    });
    const missing = per.some((p) => p.central === null) || !per.length;
    const sum = (k: "central" | "low" | "high") =>
      missing ? null : Money.sum(per.map((p) => Money.of(p[k]!))).toFixed();
    const central = sum("central");
    const adjusted = per.some((p) => p.central !== null && p.base !== null && !new D(p.central).eq(p.base));
    const labels = [
      ...new Set(
        per.flatMap((p) => [
          ...(p.context.publicHoliday ? [`Férié : ${p.context.publicHoliday}`] : []),
          ...(p.context.schoolHoliday ? [p.context.schoolHoliday] : []),
          ...p.context.events.map((e) => e.label),
        ]),
      ),
    ];
    const notes = [...new Set(per.flatMap((p) => p.notes))];
    const reliability: Reliability = d.revenue.reliability;
    const revenue: Figure = {
      ...d.revenue,
      key: "forecast_revenue_ht_calendar",
      value: central,
      status: central === null ? "missing" : "forecast",
      reliability,
      formula: `${d.revenue.formula} ; corrigée du calendrier : × effet mesuré du type de jour (férié, vacances) ÷ effet moyen des jours de référence, × (1 + effet saisi des événements)`,
      sources: [
        ...d.revenue.sources,
        "Jours fériés calculés (Code du travail L3133-1)",
        "Vacances scolaires officielles par zone",
        "Événements saisis par l'établissement",
      ],
      warnings: [...notes, ...d.revenue.warnings.filter((w) => w !== FORECAST_DISCLAIMER), FORECAST_DISCLAIMER],
    };
    return {
      date: d.date,
      weekday: d.weekday,
      base: d.revenue,
      revenue,
      low: sum("low"),
      high: sum("high"),
      reservedCovers: d.reservedCovers,
      closed: d.closed,
      drivenByReservations: per.some((p) => p.drivenByReservations),
      labels,
      adjusted,
      byEstablishment: per,
    };
  });

  const known = days.filter((d) => d.revenue.value !== null);
  const allKnown = days.length > 0 && known.length === days.length;
  const tot = (k: "low" | "high") => (allKnown ? Money.sum(days.map((d) => Money.of(d[k]!))).toFixed() : null);
  const knownTotal = known.length ? Money.sum(known.map((d) => Money.of(d.revenue.value!))).toFixed() : null;
  const total: Figure = {
    ...forecast.total,
    key: "forecast_revenue_ht_calendar_total",
    value: allKnown ? knownTotal : null,
    status: allKnown ? "forecast" : "missing",
    formula: "Somme des CA HT prévus jour par jour, corrigés du calendrier (fériés, vacances, événements)",
  };
  return {
    period: forecast.period,
    days,
    total,
    totalLow: tot("low"),
    totalHigh: tot("high"),
    knownDays: known.length,
    knownTotal,
    reservedCovers: forecast.reservedCovers,
    effects,
  };
}

/** Jour de semaine (0 = dimanche) : réexport pratique pour les pages. */
