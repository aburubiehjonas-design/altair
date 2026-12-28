/** Ventes détaillées : jours de semaine et grille des heures (FIN-SALES-009). */
import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import { SERVICE_DAY_START_HOUR } from "./service-periods";
import { coverageReliability } from "./sales-metrics-commun";
import {
  V2_MISSING,
  aggregate,
  isoWeekday,
  keysOf,
  pct2,
  WEEKDAYS,
  type AnalysisLineInput,
  type Fig,
  type HeatCell,
  type Heatmap,
} from "./sales-detail-commun";

export function heatmapOf(fig: Fig, ls: readonly AnalysisLineInput[]): Heatmap {
  const timed = ls.filter((x) => x.soldTime);
  const daysByWeekday = new Map<number, Set<string>>();
  for (const x of ls) {
    const w = isoWeekday(x.businessDate);
    const s = daysByWeekday.get(w) ?? new Set<string>();
    s.add(keysOf(x).day);
    daysByWeekday.set(w, s);
  }
  const byWeekday = WEEKDAYS.map((label, i) => {
    const w = i + 1;
    const mine = ls.filter((x) => isoWeekday(x.businessDate) === w);
    const a = aggregate(mine);
    const days = daysByWeekday.get(w)?.size ?? 0;
    return {
      weekday: w,
      label,
      ht: fig(
        `weekday_${w}_ht`,
        `CA HT — ${label}`,
        mine.length ? a.ht.toFixed() : null,
        "EUR",
        "high",
        `Σ CA HT des ${label.toLowerCase()}s de la période`,
        mine.length ? [] : [`Aucune vente un ${label.toLowerCase()}.`],
      ),
      days: fig(
        `weekday_${w}_days`,
        `Jours de vente — ${label}`,
        String(days),
        "count",
        "high",
        "Jours (par établissement) avec au moins une vente",
      ),
      averageHt: fig(
        `weekday_${w}_avg`,
        `CA HT moyen — ${label}`,
        days ? a.ht.div(days).round().toFixed() : null,
        "EUR",
        "high",
        "CA HT du jour de semaine ÷ jours de vente correspondants, arrondi au centime",
        days ? [] : [`Aucune vente un ${label.toLowerCase()}.`],
      ),
      tickets: fig(
        `weekday_${w}_tickets`,
        `Tickets — ${label}`,
        mine.length ? String(a.tickets) : null,
        "count",
        "high",
        "Tickets distincts",
      ),
    };
  });
  if (!timed.length) {
    return {
      hours: [],
      cells: [],
      byWeekday,
      max: null,
      coverage: fig("heatmap_coverage", "Couverture horaire", null, "percent", "none", "Lignes horodatées ÷ lignes", [
        V2_MISSING("« heure »"),
      ]),
    };
  }
  const cov = new D(timed.length).div(ls.length);
  const rel = coverageReliability(cov);
  const warn = cov.lt(1) ? [`${pluriel(ls.length - timed.length, "ligne")} sans heure : hors grille.`] : [];
  // Un jour importé sans aucune heure ne dit rien de ses créneaux : le compter tirait toutes les moyennes vers le bas.
  const timedDays = new Map<number, Set<string>>();
  for (const x of timed) {
    const w = isoWeekday(x.businessDate);
    const s = timedDays.get(w) ?? new Set<string>();
    s.add(keysOf(x).day);
    timedDays.set(w, s);
  }
  const cells = new Map<string, AnalysisLineInput[]>();
  for (const x of timed) {
    const k = `${isoWeekday(x.businessDate)}|${Number(x.soldTime!.slice(0, 2))}`;
    const c = cells.get(k);
    if (c) c.push(x);
    else cells.set(k, [x]);
  }
  // Colonnes dans l'ordre de la soirée : 22 h, 23 h, 0 h, 1 h (et non 0 h en tête, suivi de dix colonnes vides).
  const ranks = [...cells.keys()].map((k) => {
    const h = Number(k.split("|")[1]);
    return h < SERVICE_DAY_START_HOUR ? h + 24 : h;
  });
  const first = Math.min(...ranks);
  const span = Array.from({ length: Math.max(...ranks) - first + 1 }, (_, i) => (first + i) % 24);
  let max: Money | null = null;
  const out: HeatCell[] = [];
  for (let w = 1; w <= 7; w++) {
    const days = timedDays.get(w)?.size ?? 0;
    for (const h of span) {
      const ls2 = cells.get(`${w}|${h}`) ?? [];
      const a = aggregate(ls2);
      const avg = days && ls2.length ? a.ht.div(days).round() : null;
      if (avg && (!max || avg.compare(max) > 0)) max = avg;
      const hl = `${WEEKDAYS[w - 1]} ${String(h).padStart(2, "0")} h`;
      out.push({
        weekday: w,
        hour: h,
        ht: fig(
          `heat_${w}_${h}_ht`,
          `CA HT — ${hl}`,
          ls2.length ? a.ht.toFixed() : null,
          "EUR",
          rel,
          "Σ CA HT des lignes vendues dans ce créneau",
          ls2.length ? warn : ["Aucune vente dans ce créneau."],
        ),
        averageHt: fig(
          `heat_${w}_${h}_avg`,
          `CA HT moyen — ${hl}`,
          avg ? avg.toFixed() : null,
          "EUR",
          rel,
          "CA HT du créneau ÷ jours de ce jour de semaine dont les heures sont connues, arrondi au centime",
          avg ? warn : ["Aucune vente dans ce créneau."],
        ),
        tickets: fig(
          `heat_${w}_${h}_tickets`,
          `Tickets — ${hl}`,
          ls2.length ? String(a.tickets) : null,
          "count",
          rel,
          "Tickets distincts ayant une ligne dans ce créneau",
        ),
      });
    }
  }
  return {
    hours: span,
    cells: out,
    byWeekday,
    max: max ? max.toFixed() : null,
    coverage: fig(
      "heatmap_coverage",
      "Couverture horaire",
      pct2(cov),
      "percent",
      rel,
      "Lignes horodatées ÷ lignes × 100",
      warn,
    ),
  };
}
