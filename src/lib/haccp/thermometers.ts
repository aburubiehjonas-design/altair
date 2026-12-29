/**
 * Vérification mensuelle des thermomètres (v0.399) : règles pures, sans base de données.
 * Méthode du bain d'eau glacée (glace pilée + un peu d'eau, bien remuer) : la valeur de référence est 0 °C.
 * Tolérance retenue par ALTAIR : ± 1 °C (précision courante d'un thermomètre-sonde de cuisine). Au-delà, le thermomètre
 * n'est plus fiable : on le retire et on le remplace (ou on le recale s'il le permet), puis on le revérifie.
 * Ce n'est pas un étalonnage métrologique (laboratoire accrédité) : c'est le contrôle de routine demandé par le plan de
 * maîtrise sanitaire pour prouver que les relevés sont justes.
 */
import { D } from "@/lib/finance/decimal";

/** Valeur de référence du bain d'eau glacée (°C). */
export const THERMO_REFERENCE = "0";
/** Écart toléré, en valeur absolue (°C). */
export const THERMO_TOLERANCE = "1";
/** Une vérification par mois : au-delà de 30 jours, le thermomètre est « à vérifier ». */
export const THERMO_EVERY_DAYS = 30;
/** Rappel visible quelques jours avant l'échéance. */
export const THERMO_SOON_DAYS = 5;
/** Tant qu'un thermomètre reste à vérifier, le rappel au responsable est renvoyé au plus une fois par semaine. */
export const THERMO_REMIND_EVERY_DAYS = 7;

export const THERMOMETER_KINDS = [
  { code: "sonde", label: "Thermomètre-sonde (à piquer)" },
  { code: "infrarouge", label: "Thermomètre infrarouge (laser)" },
  { code: "enceinte", label: "Thermomètre d'enceinte (frigo, congélateur)" },
] as const;
export type ThermometerKind = (typeof THERMOMETER_KINDS)[number]["code"];
export const thermometerKindLabel = (c: string) => THERMOMETER_KINDS.find((k) => k.code === c)?.label ?? c;

/** Ce que l'équipe a fait d'un thermomètre non fiable. */
export const THERMO_ACTIONS = [
  { code: "retire", label: "Retiré, ne plus l'utiliser" },
  { code: "recale", label: "Recalé (réglé à 0 °C) puis revérifié" },
  { code: "remplace", label: "Remplacé par un thermomètre neuf" },
] as const;
export type ThermoAction = (typeof THERMO_ACTIONS)[number]["code"];
export const thermoActionLabel = (c: string | null | undefined) =>
  c ? (THERMO_ACTIONS.find((a) => a.code === c)?.label ?? c) : null;

/** Écart à 0 °C (1 décimale) et conformité. `measured` est déjà validé par parseTemperature (« -0.4 »). */
export function thermoCheck(measured: string): { deviation: string; conform: boolean } {
  const dev = new D(measured).minus(THERMO_REFERENCE).toDecimalPlaces(1);
  return { deviation: dev.toFixed(1), conform: dev.abs().lte(THERMO_TOLERANCE) };
}

export type ThermoStatus = "a_jour" | "bientot" | "a_verifier" | "non_fiable";

const dayMs = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / dayMs);

/**
 * État d'un thermomètre au jour `today` (AAAA-MM-JJ, Paris) d'après sa dernière vérification non annulée.
 * Dernière vérification hors tolérance = « non fiable » (à remplacer ou recaler puis revérifier), quelle que soit sa date.
 */
export function thermoStatus(
  last: { day: string; conform: boolean } | null,
  today: string,
): { status: ThermoStatus; dueOn: string | null; daysLeft: number | null } {
  if (!last) return { status: "a_verifier", dueOn: null, daysLeft: null };
  if (!last.conform) return { status: "non_fiable", dueOn: null, daysLeft: null };
  const dueOn = new Date(Date.parse(`${last.day}T12:00:00Z`) + THERMO_EVERY_DAYS * dayMs).toISOString().slice(0, 10);
  const daysLeft = daysBetween(today, dueOn);
  return { status: daysLeft < 0 ? "a_verifier" : daysLeft <= THERMO_SOON_DAYS ? "bientot" : "a_jour", dueOn, daysLeft };
}

export const THERMO_STATUS_LABEL: Record<ThermoStatus, string> = {
  a_jour: "À jour",
  bientot: "À vérifier bientôt",
  a_verifier: "À vérifier",
  non_fiable: "Non fiable",
};

/** Le geste, en une phrase, affiché au moment de la vérification. */
export const ICE_BATH_STEPS = [
  "Verre de glaçons + un peu d'eau",
  "Sonde au centre, 3 minutes",
  "Lire : entre −1 et +1 °C",
] as const;
