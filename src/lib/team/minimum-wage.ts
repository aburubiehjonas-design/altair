/**
 * Contrôle du salaire minimum d'un contrat (aide, non bloquante) : le SMIC et, depuis le tour 41 de l'audit RH (C02-135), le
 * minimum conventionnel HCR du niveau et de l'échelon, le plus élevé des deux (grille datée ci-dessous, à vérifier avec
 * l'expert-comptable, K-037). Elle sert aussi au bouton « SMIC » du contrat.
 *
 * SMIC horaire brut en métropole, DATÉ (REG-004) : le contrôle et les calculs utilisent le montant en vigueur à la date
 * concernée. Sources vérifiées le 02/12/2026, 12,51 € revérifié le 05/12/2026 (entreprendre.service-public.gouv.fr, actualité A17008) :
 *  - 12,51 € au 1er décembre 2026 (+1,6 %, décret n° 2026-1082 du 25/11/2026) : DREETS Normandie « Revalorisation annuelle
 *    du SMIC au 1er décembre 2026 », Code du travail numérique « Augmentation du SMIC au 1er décembre 2026 » ;
 *  - 12,31 € au 1er juin 2026 (+2,41 %, revalorisation automatique) : info.gouv.fr « Le SMIC revalorisé le 1er juin 2026 » ;
 *  - 12,02 € au 1er janvier 2026 (+1,18 %) : info.gouv.fr « Le SMIC revalorisé au 1er janvier 2026 » (montant déduit du taux) ;
 *  - 11,88 € au 1er novembre 2024.
 * À compléter à chaque revalorisation (une ligne de plus, jamais de modification d'une ligne passée).
 */
import { D } from "@/lib/finance/decimal";
import { apprenticeMinimum, apprenticeShare, professionalShare } from "./apprentice-pay";

export const SMIC_HISTORY: readonly { from: string; hourlyGross: string }[] = [
  { from: "2024-11-01", hourlyGross: "11.88" },
  { from: "2026-01-01", hourlyGross: "12.02" },
  { from: "2026-06-01", hourlyGross: "12.31" },
  { from: "2026-12-01", hourlyGross: "12.51" },
];

export const SMIC_REFERENCE = {
  verifiedOn: "2026-12-05",
  source:
    "service-public.gouv.fr, info.gouv.fr, DREETS et Code du travail numérique (montant en métropole, salarié majeur)",
} as const;

/**
 * Annonce officielle pour le 1er janvier suivant : le montant ne change pas, la hausse du 1er décembre 2026 couvrait déjà
 * celle de janvier (compte rendu du Conseil des ministres du 17/12/2026, lu le 26/12/2026). Seul Mayotte passe à 10,03 €
 * (décret n° 2026-1196 du 17/12/2026).
 */
export const SMIC_ANNOUNCED = {
  on: "2027-01-01",
  hourlyGross: "12.51",
  announcedOn: "2026-12-17",
  url: "https://www.vie-publique.fr/discours/305830-relevement-du-salaire-minimum-de-croissance-mayotte-conseil-17122026",
} as const;

/** SMIC horaire brut en vigueur à une date (AAAA-MM-JJ) ; null avant le premier montant connu. */
export function smicOn(on: string): string | null {
  let v: string | null = null;
  for (const s of SMIC_HISTORY) if (s.from <= on) v = s.hourlyGross;
  return v;
}

/**
 * Minima conventionnels HCR (IDCC 1979), taux horaires bruts par niveau et échelon, DATÉS comme le SMIC.
 * Avenant n° 36 du 4 juin 2026, étendu par arrêté du 12 octobre 2026 (JO du 15 octobre 2026), en vigueur le 1er novembre 2026.
 * Sources lues le 05/12/2026, concordantes : GHR « Revalorisation du SMIC au 1er décembre 2026 : impact sur les salaires dans la
 * branche », Juristique « Salaires des hôtels et cafés restaurants (HCR) en 2026 », Panoraveille « Salaires HCR : nouvelle grille
 * au 1er novembre 2026 » ; texte de l'arrêté sur Légifrance non relu. Depuis le 1er décembre 2026, tout le niveau I est sous le
 * SMIC (12,51 €) : c'est le SMIC qui s'applique (une grille n'est jamais indexée automatiquement sur le SMIC).
 * Relue le 25/12/2026 : même grille sur la page du GHR au 1er décembre 2026 ; le Code du travail numérique confirme que le
 * plus favorable du SMIC et du minimum conventionnel s'applique (code.travail.gouv.fr/contribution/1979-quel-est-le-salaire-minimum).
 * Mise à jour : ajouter une grille datée à chaque nouvel avenant étendu, sans modifier les grilles passées.
 */
export const HCR_GRID_HISTORY: readonly {
  from: string;
  reference: string;
  grid: Record<string, Record<string, string>>;
}[] = [
  {
    from: "2026-11-01",
    reference: "avenant n° 36 du 4 juin 2026 (arrêté d'extension du 12 octobre 2026)",
    grid: {
      I: { "1": "12.31", "2": "12.37", "3": "12.47" },
      II: { "1": "12.58", "2": "12.80", "3": "13.43" },
      III: { "1": "13.59", "2": "13.81", "3": "14.28" },
      IV: { "1": "14.69", "2": "15.07", "3": "15.71" },
      V: { "1": "18.80", "2": "22.22", "3": "28.68" },
    },
  },
];

/** Avenant de la grille HCR en vigueur à une date ; null avant la première grille connue. */
export const hcrReferenceOn = (on: string): string | null =>
  HCR_GRID_HISTORY.filter((x) => x.from <= on).at(-1)?.reference ?? null;

/** Minimum conventionnel HCR d'un niveau et d'un échelon à une date ; null si inconnu (pas de grille, niveau ou échelon absent). */
export function hcrMinimumOn(
  level: string | null | undefined,
  step: string | null | undefined,
  on: string,
): { hourlyGross: string; reference: string } | null {
  if (!level || !step) return null;
  const g = HCR_GRID_HISTORY.filter((x) => x.from <= on).at(-1);
  const v = g?.grid[level]?.[step];
  return g && v ? { hourlyGross: v, reference: g.reference } : null;
}

/**
 * Taux horaire brut minimum à proposer (bouton « SMIC » du contrat) : le plus élevé du SMIC et du minimum HCR du niveau et de
 * l'échelon choisis, à la date de début du contrat. Pour un salarié majeur ; à valider par l'expert-comptable.
 */
export function minimumHourlyOn(
  level: string | null | undefined,
  step: string | null | undefined,
  on: string,
): { hourlyGross: string; smic: string | null; hcr: string | null; source: "smic" | "hcr" } | null {
  const smic = smicOn(on);
  const hcr = hcrMinimumOn(level, step, on)?.hourlyGross ?? null;
  if (!smic && !hcr) return null;
  if (hcr && (!smic || new D(hcr).gt(smic))) return { hourlyGross: hcr, smic, hcr, source: "hcr" };
  return { hourlyGross: smic!, smic, hcr, source: "smic" };
}

/** Contrats sans contrôle du SMIC entier : rémunération en pourcentage du SMIC (apprentissage, professionnalisation), gratification de stage, non-salarié. */
const NOT_CHECKED = new Set(["apprentissage", "professionnalisation", "stage", "dirigeant"]);

/** Taux « 12.5100 » écrit comme on le saisit : « 12,51 ». */
export const tauxSaisi = (v: string): string =>
  (v.split(".")[1]?.length === 4 ? v.replace(/0+$/, "").replace(/\.$/, "") : v).replace(".", ",");

/**
 * Taux minimum à préremplir dans un formulaire quand le poste, la date de début ou le type de contrat change ; null = ne
 * toucher à rien. Un taux ou un salaire saisi n'est jamais remplacé, y compris un salaire mensuel sans taux horaire
 * (C12-158) ; seul le minimum déjà proposé suit les autres champs (C02-135, C12-156). Vide pour un stage ou une alternance,
 * dont la rémunération suit une autre règle (C12-157).
 */
export function tauxAPreremplir(c: {
  kind: string;
  level: string;
  step: string;
  start: string;
  today: string;
  /** Valeurs affichées, telles que saisies. */
  hourly: string;
  monthly: string;
  /** Dernier taux proposé par ALTAIR, vide sinon. */
  proposed: string;
}): string | null {
  const vierge = !c.hourly.trim() && !c.monthly.trim();
  if (!vierge && (!c.proposed || c.hourly !== c.proposed)) return null;
  if (NOT_CHECKED.has(c.kind)) return "";
  const m = minimumHourlyOn(c.level, c.step, /^\d{4}-\d{2}-\d{2}$/.test(c.start) ? c.start : c.today);
  return m ? tauxSaisi(m.hourlyGross) : null;
}

export type WageContract = {
  kind: string;
  weeklyHours: string | null;
  hourlyRateGross: string | null;
  monthlyGross: string | null;
};

/** Âge en années révolues à une date (AAAA-MM-JJ). */
export const ageAt = (birth: string, on: string) => {
  const [by, bm, bd] = birth.split("-").map(Number) as [number, number, number];
  const [y, m, d] = on.split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
};

/**
 * Heures hebdomadaires « payées » au sens du SMIC : au-delà de 35 h, chaque heure compte avec sa majoration HCR
 * (+10 % de 36 à 39 h, +20 % de 40 à 43 h, +50 % au-delà). Un salaire mensuel qui inclut ces majorations est ainsi
 * comparé au SMIC sur la bonne base (REG-004 : sinon le taux apparent est gonflé).
 */
export function weightedWeeklyHours(hours: D): D {
  const seg = (lo: number, hi: number) => D.max(0, D.min(hours, hi).minus(lo));
  return seg(0, 35)
    .plus(seg(35, 39).times("1.10"))
    .plus(seg(39, 43).times("1.20"))
    .plus(D.max(0, hours.minus(43)).times("1.50"));
}

/** Taux horaire brut du contrat, arrondi au centime (12,5099 € saisi pour 12,51 € n'est pas signalé) ; null s'il n'est pas à contrôler. */
function contractRate(c: WageContract): D | null {
  return NOT_CHECKED.has(c.kind) ? null : paidRate(c);
}
function paidRate(c: WageContract): D | null {
  let rate: D | null = null;
  if (c.hourlyRateGross && new D(c.hourlyRateGross).gt(0)) rate = new D(c.hourlyRateGross);
  else if (c.monthlyGross && c.weeklyHours && new D(c.weeklyHours).gt(0))
    rate = new D(c.monthlyGross).div(weightedWeeklyHours(new D(c.weeklyHours)).times(52).div(12));
  return rate && rate.toDecimalPlaces(2, D.ROUND_HALF_UP);
}

/**
 * Taux horaire brut du contrat (le taux saisi, sinon salaire mensuel ÷ heures mensualisées majorées) s'il est inférieur
 * au SMIC en vigueur à la date `on`, sinon null. Mineur : plancher abattu (−20 % avant 17 ans, −10 % de 17 à 18 ans),
 * le plus bas possible ; un taux en dessous est donc toujours irrégulier (l'abattement cesse après 6 mois de pratique
 * dans la branche : à vérifier avec l'expert-comptable). Pas de contrôle pour les contrats listés plus haut ni sans
 * rémunération saisie.
 */
export function belowSmic(
  c: WageContract,
  birthDate: string | null,
  on: string,
): { rate: string; smic: string } | null {
  const base = smicOn(on);
  const r = contractRate(c);
  if (!base || !r) return null;
  const age = birthDate ? ageAt(birthDate, on) : null;
  const factor = age !== null && age < 17 ? "0.8" : age !== null && age < 18 ? "0.9" : "1";
  const smic = new D(base).times(factor).toDecimalPlaces(2, D.ROUND_HALF_UP);
  return r.lt(smic) ? { rate: r.toFixed(2), smic: smic.toFixed(2) } : null;
}

/** Taux du contrat sous le minimum : le montant à atteindre, et s'il vient du SMIC ou de la grille HCR. */
export type BelowMinimum = {
  rate: string;
  minimum: string;
  source: "smic" | "hcr" | "apprenti" | "pro";
  level?: string;
};

/**
 * Taux horaire brut du contrat s'il est sous le minimum à la date `on` : le SMIC, ou le minimum HCR du niveau et de
 * l'échelon quand il est plus élevé (C02-135). Le minimum HCR n'est pas comparé pour un mineur (abattement propre à la
 * branche, non vérifié) ni pour un forfait en jours (pas de taux horaire) : le SMIC seul reste contrôlé.
 */
export function belowMinimum(
  c: WageContract & { level?: string | null; step?: string | null; timeMeasure?: string | null },
  birthDate: string | null,
  on: string,
  /** Début du contrat en alternance, première version : sans lui ou sans date de naissance, l'alternant n'est pas contrôlé. */
  trainingSince?: string | null,
): BelowMinimum | null {
  if (c.kind === "apprentissage") {
    const share = trainingSince && birthDate ? apprenticeShare(trainingSince, birthDate, on) : null;
    const base = share && minimumHourlyOn("I", "1", on);
    const r = paidRate(c);
    if (!share || !base || !r) return null;
    const minimum = apprenticeMinimum(base.hourlyGross, share.pct);
    return r.lt(minimum)
      ? { rate: r.toFixed(2), minimum, source: "apprenti", level: `${share.label}, ${share.pct} %` }
      : null;
  }
  if (c.kind === "professionnalisation") {
    const share = trainingSince && birthDate ? professionalShare(trainingSince, birthDate, on) : null;
    const smic = smicOn(on);
    const r = paidRate(c);
    if (!share || !smic || !r) return null;
    const hcr = share.pct === 100 ? hcrMinimumOn(c.level, c.step, on) : null;
    const branch = hcr && apprenticeMinimum(hcr.hourlyGross, 85);
    const own = apprenticeMinimum(smic, share.pct);
    const minimum = branch && new D(branch).gt(own) ? branch : own;
    const part = minimum === own ? (share.pct === 100 ? "SMIC" : `${share.pct} % du SMIC`) : "85 % du minimum HCR";
    return r.lt(minimum) ? { rate: r.toFixed(2), minimum, source: "pro", level: `${share.label}, ${part}` } : null;
  }
  const min = minimumHourlyOn(c.level, c.step, on);
  const minor = birthDate !== null && ageAt(birthDate, on) < 18;
  if (min?.source === "hcr" && !minor && c.timeMeasure !== "jours") {
    const r = contractRate(c);
    return r?.lt(min.hourlyGross)
      ? { rate: r.toFixed(2), minimum: min.hourlyGross, source: "hcr", level: `${c.level}-${c.step}` }
      : null;
  }
  const s = belowSmic(c, birthDate, on);
  return s && { rate: s.rate, minimum: s.smic, source: "smic" };
}

/**
 * Recoupement avec l'INSEE (v0.764) : montants mensuels publiés (série BDM 000822484 pour le SMIC horaire brut,
 * 000822483 pour le minimum garanti, lues sans clé, Licence Ouverte 2.0). Compare chaque mois publié depuis la
 * première valeur connue d'ALTAIR avec la valeur datée d'ALTAIR au 1er du mois. Les revalorisations ont lieu le 1er.
 * `ok` faux : une revalorisation publiée n'est pas encore dans ALTAIR (ou une valeur diffère) → alerte au porteur.
 */
export interface RateCheck {
  ok: boolean;
  /** Dernier mois publié par l'INSEE (AAAA-MM-01) et sa valeur ; null si aucune lecture. */
  latest: { period: string; insee: string; altair: string | null } | null;
  mismatches: { period: string; insee: string; altair: string | null }[];
}
export function compareWithInsee(
  observations: readonly { period: string; value: string | null }[],
  altairOn: (day: string) => string | null,
  since: string,
): RateCheck {
  const rows = observations
    .filter((o) => o.value !== null && o.period >= since)
    .map((o) => ({ period: o.period, insee: new D(o.value!).toFixed(2), altair: altairOn(o.period) }))
    .sort((a, b) => a.period.localeCompare(b.period));
  const mismatches = rows.filter((r) => r.altair === null || !new D(r.altair).eq(r.insee));
  return { ok: rows.length > 0 && !mismatches.length, latest: rows.at(-1) ?? null, mismatches };
}
