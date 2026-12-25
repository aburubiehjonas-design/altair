/**
 * Éléments variables de paie (préparation pour le cabinet) : heures par semaine, heures complémentaires
 * et supplémentaires par tranche de majoration de la convention HCR (IDCC 1979, avenant n° 2 du 5 février 2007) :
 * de la 36e à la 39e heure +10 %, de la 40e à la 43e +20 %, à partir de la 44e +50 %.
 * C'est une aide à la saisie : le bulletin reste établi par le cabinet de paie (contingent, repos compensateur,
 * modulation, cadres au forfait et temps partiel aménagé ne sont pas traités).
 */
import { paidAbsenceTenths, type PaidAbsenceDay } from "./hour-bank-absences";

export const LEGAL_WEEK_MIN = 35 * 60;

export type WeekSplit = {
  /** Temps partiel : heures au-delà du contrat, jusqu'à 35 h (total de comp10 + comp25). */
  complementary: number;
  /** Complémentaires jusqu'au dixième de la durée du contrat (+10 %). */
  comp10: number;
  /** Complémentaires au-delà du dixième (+25 %). */
  comp25: number;
  /** 36e à 39e heure (+10 %). */
  ot10: number;
  /** 40e à 43e heure (+20 %). */
  ot20: number;
  /** 44e heure et au-delà (+50 %). */
  ot50: number;
};

/** Répartit les minutes travaillées d'une semaine. `contractMin` null (extra) : pas d'heures complémentaires. */
export function splitWeek(workedMin: number, contractMin: number | null): WeekSplit {
  const w = Math.max(0, Math.round(workedMin));
  const band = (from: number, to: number) => Math.max(0, Math.min(w, to) - from);
  const complementary =
    contractMin !== null && contractMin < LEGAL_WEEK_MIN ? Math.max(0, Math.min(w, LEGAL_WEEK_MIN) - contractMin) : 0;
  // FIN-012 : complémentaires majorées de 10 % jusqu'au dixième du contrat, de 25 % au-delà (art. L3123-29 du Code du travail).
  const comp10 = contractMin !== null ? Math.min(complementary, Math.floor(contractMin / 10)) : 0;
  return {
    complementary,
    comp10,
    comp25: complementary - comp10,
    ot10: band(35 * 60, 39 * 60),
    ot20: band(39 * 60, 43 * 60),
    ot50: Math.max(0, w - 43 * 60),
  };
}

/**
 * Heures majorées comprises dans le salaire d'une semaine payée sur la base du contrat (bande d'heures) : chaque jour sous
 * contrat porte 1/7 de celles de sa semaine, comme les heures dues (`contractWeek`). Une embauche le jeudi à 39 h donnait les
 * 4 heures de la semaine entière (C02-183). `weekly` : durée hebdomadaire de chaque jour, null hors contrat.
 */
export function contractualWeekSplit(weekly: readonly (number | null)[]): WeekSplit {
  const sum = weekly.reduce((t, m) => (m === null ? t : addSplits(t, splitWeek(m, m))), EMPTY_SPLIT);
  return {
    ...EMPTY_SPLIT,
    ot10: Math.round(sum.ot10 / 7),
    ot20: Math.round(sum.ot20 / 7),
    ot50: Math.round(sum.ot50 / 7),
  };
}

/**
 * Audit RH du 18/12 (RHP-01, v0.596) : la même semaine, sans les heures majorées prévues au contrat. Un CDI 39 h paie déjà la
 * 36e à la 39e heure dans son salaire mensuel (169 h) : seules les heures au-delà de la durée du contrat (au moins 35 h) sont
 * de vraies heures supplémentaires à ajouter au bulletin. Les complémentaires d'un temps partiel sont toujours au-delà.
 * `contractMin` null (extra) : seuil à 35 h.
 */
export function splitBeyondContract(workedMin: number, contractMin: number | null): WeekSplit {
  const all = splitWeek(workedMin, contractMin);
  const w = Math.max(0, Math.round(workedMin));
  const t = Math.max(LEGAL_WEEK_MIN, contractMin ?? 0);
  const band = (from: number, to: number) => Math.max(0, Math.min(w, to) - Math.max(from, t));
  return {
    ...all,
    ot10: band(35 * 60, 39 * 60),
    ot20: band(39 * 60, 43 * 60),
    ot50: Math.max(0, w - Math.max(43 * 60, t)),
  };
}

export const addSplits = (a: WeekSplit, b: WeekSplit): WeekSplit => ({
  complementary: a.complementary + b.complementary,
  comp10: a.comp10 + b.comp10,
  comp25: a.comp25 + b.comp25,
  ot10: a.ot10 + b.ot10,
  ot20: a.ot20 + b.ot20,
  ot50: a.ot50 + b.ot50,
});
export const subSplits = (a: WeekSplit, b: WeekSplit): WeekSplit => ({
  complementary: a.complementary - b.complementary,
  comp10: a.comp10 - b.comp10,
  comp25: a.comp25 - b.comp25,
  ot10: a.ot10 - b.ot10,
  ot20: a.ot20 - b.ot20,
  ot50: a.ot50 - b.ot50,
});
/**
 * Heures supplémentaires converties en repos (réglage « au lieu d'être payées », RH-02, v0.542) : les heures au-delà de
 * la durée du contrat (au moins 35 h) sortent des colonnes payées et vont dans `restMin`. Les heures prévues au contrat
 * (39 h → 36e à 39e heure majorées) et les heures complémentaires d'un temps partiel restent payées.
 */
export function splitWithRest(
  split: WeekSplit,
  contractMin: number | null,
): { paid: WeekSplit; restMin: number; restCreditMin: number } {
  const t = Math.max(35 * 60, contractMin ?? 0);
  const keep10 = Math.min(split.ot10, Math.max(0, t - 35 * 60));
  const keep20 = Math.min(split.ot20, Math.max(0, t - 39 * 60));
  const keep50 = Math.min(split.ot50, Math.max(0, t - 43 * 60));
  const r10 = split.ot10 - keep10,
    r20 = split.ot20 - keep20,
    r50 = split.ot50 - keep50;
  const restMin = r10 + r20 + r50;
  // Audit ChatGPT PEO-09 (v0.565) : repos équivalent majoré (+10 %, +20 %, +50 %), même calcul que le compteur Congés.
  const restCreditMin = Math.round((r10 * 110 + r20 * 120 + r50 * 150) / 100);
  return { paid: { ...split, ot10: keep10, ot20: keep20, ot50: keep50 }, restMin, restCreditMin };
}

/**
 * Congés payés comptés dans le seuil des heures supplémentaires d'une semaine (audit 360°, C02-001). Depuis l'arrêt de la
 * Cour de cassation du 10 septembre 2025 (n° 23-14.455, service-public.gouv.fr A18461), un jour de congé payé pris dans la
 * semaine compte pour savoir si le seuil de 35 h est dépassé ; le BOSS le compte pour sa durée habituelle (exemple :
 * 24 h travaillées + 2 jours de congé de 7 h = 38 h, soit 3 h supplémentaires).
 *
 * Durée habituelle d'un jour : 1/5 de la semaine du contrat, comme la bande d'heures et le repos compensateur. Jours
 * travaillés et jours de congé ne dépassent jamais 5 ensemble : un congé posé sur un jour de repos (décompte en jours
 * ouvrables) n'ajoute rien. Extra et temps partiel : 0 (l'arrêt porte sur les heures supplémentaires d'un temps complet).
 * Ces minutes ne sont ni travaillées ni payées ici : elles déplacent seulement le seuil.
 */
export function paidLeaveThresholdMinutes(
  contractMin: number | null,
  leave: readonly PaidAbsenceDay[],
  workedDates: Iterable<string>,
): number {
  if (contractMin === null || contractMin < LEGAL_WEEK_MIN || !leave.length) return 0;
  const worked = new Set(workedDates);
  // Journée entière de congé et heures le même jour : les heures priment.
  const kept = leave.filter((a) => a.part !== "journee" || !worked.has(a.date));
  const half = new Set(kept.filter((a) => a.part !== "journee").map((a) => a.date));
  const used = [...worked].reduce((t, d) => t + (half.has(d) ? 1 : 2), 0);
  const tenths = [...paidAbsenceTenths(kept).values()].reduce((t, n) => t + n, 0);
  return Math.round((contractMin * Math.min(tenths, Math.max(0, 10 - used))) / 10);
}

export const EMPTY_SPLIT: WeekSplit = { complementary: 0, comp10: 0, comp25: 0, ot10: 0, ot20: 0, ot50: 0 };

/**
 * FIN-012 : une semaine travaillée dans plusieurs établissements de la même société est décomptée en entier ; les heures
 * majorées reviennent à l'établissement où elles ont été faites, dans l'ordre des jours (la 36e heure est celle du jour
 * où le cumul de la semaine dépasse 35 h). Un même jour dans deux établissements : la part majorée du jour est partagée
 * au prorata des minutes de chacun (reste à l'établissement qui a le plus d'heures ce jour-là), jamais selon l'ordre des
 * identifiants. Renvoie la part de chaque établissement. `leaveMin` : congés payés de la semaine comptés dans le seuil
 * (`paidLeaveThresholdMinutes`), placés avant les heures travaillées : toutes les heures majorées restent des heures faites.
 */
export function splitWeekAcross(
  days: readonly { date: string; establishmentId: string; minutes: number }[],
  contractMin: number | null,
  split: (workedMin: number, contractMin: number | null) => WeekSplit = splitWeek,
  leaveMin = 0,
): Map<string, WeekSplit> {
  const out = new Map<string, WeekSplit>();
  const byDate = new Map<string, Map<string, number>>();
  for (const d of days) {
    const m = Math.max(0, Math.round(d.minutes));
    const g = byDate.get(d.date) ?? new Map<string, number>();
    g.set(d.establishmentId, (g.get(d.establishmentId) ?? 0) + m);
    byDate.set(d.date, g);
  }
  let cum = Math.max(0, Math.round(leaveMin));
  for (const date of [...byDate.keys()].sort()) {
    const g = [...byDate.get(date)!.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const total = g.reduce((t, [, m]) => t + m, 0);
    const part = subSplits(split(cum + total, contractMin), split(cum, contractMin));
    cum += total;
    if (g.length === 1 || total === 0) {
      const [e] = g[0]!;
      out.set(e, addSplits(out.get(e) ?? EMPTY_SPLIT, part));
      continue;
    }
    const shares = g.map(([e]) => [e, { ...EMPTY_SPLIT }] as [string, WeekSplit]);
    for (const k of ["comp10", "comp25", "ot10", "ot20", "ot50"] as const) {
      let given = 0;
      g.forEach(([, m], i) => {
        const v = Math.floor((part[k] * m) / total);
        shares[i]![1][k] = v;
        given += v;
      });
      shares[0]![1][k] += part[k] - given;
    }
    for (const [e, sp] of shares)
      out.set(e, addSplits(out.get(e) ?? EMPTY_SPLIT, { ...sp, complementary: sp.comp10 + sp.comp25 }));
  }
  return out;
}

/** Lundis des semaines rattachées au mois : celles dont le lundi tombe dans le mois (règle affichée à l'écran). */
export function mondaysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let d = new Date(Date.UTC(y, m - 1, 1)); d.getUTCMonth() === m - 1; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 1) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** « 7,50 » : minutes en heures décimales, à la française (pour le cabinet). */
export const decimalHours = (min: number) => (Math.round((min / 60) * 100) / 100).toFixed(2).replace(".", ",");
