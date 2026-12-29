/** Textes du registre de refroidissement rapide (historique, export Excel, dossier PDF, vue contrôleur). */
import { toDecimal } from "@/lib/finance/decimal";
import { fmtTime } from "@/lib/format/date-heure";
import { coolingMethodLabel, formatMinutes, sortCurve, tropRapide, type CurvePoint } from "./cooling";

type CoolingFields = {
  coolingMethod: string | null;
  coolingMethodName: string | null;
  quantityKg: string | null;
  container: string | null;
  targetTemp: string | null;
  maxMinutes: number | null;
  dangerMinutes: number | null;
  dangerExitAt: Date | string | null;
  status: string;
  endAt: Date | string | null;
  startTemp?: string | null;
  cancelledAt?: Date | string | null;
  endTemp?: string | null;
};

const c = (v: string) => v.replace(".", ",");
/** « 10.0 » → « 10 », « 2.5 » → « 2,5 » (température de consigne). */
export const degText = (v: string) => c(v.replace(/\.0$/, ""));
/** « 6.00 » → « 6 », « 4.50 » → « 4,5 » (sans toucher aux entiers). */
export const kgText = (v: string) => c(v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

/** « Cellule cuisine · 6 kg · bac GN 1/1 » */
export function coolingSummaryText(p: CoolingFields): string {
  return [
    p.coolingMethodName ?? (p.coolingMethod ? coolingMethodLabel(p.coolingMethod) : "Méthode non précisée"),
    p.quantityKg ? `${kgText(p.quantityKg)} kg` : null,
    p.container,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Réponse à « En combien de temps le produit a quitté la zone de danger ? » */
export function dangerExitText(p: CoolingFields): string {
  const target = degText(p.targetTemp ?? "10");
  if (p.dangerMinutes !== null && p.dangerExitAt)
    return `sous ${target} °C en ${formatMinutes(p.dangerMinutes)} (à ${fmtTime(p.dangerExitAt)})${tropRapide(p.startTemp, p.dangerMinutes) ? ", durée à vérifier" : ""}`;
  // C01-302 : annulé avant la mesure de fin, il restait « en cours » pour toujours au registre et au dossier.
  if (p.status === "en_cours") return p.cancelledAt ? "annulé avant la mesure de fin" : "en cours";
  // Refroidissement noté en deux mesures (départ et fin) : la fin sous la consigne répond, sans durée calculée entre les deux.
  if (p.endAt && p.endTemp && toDecimal(p.endTemp).lt(toDecimal(p.targetTemp ?? "10")))
    return `sous ${target} °C à la dernière mesure (${fmtTime(p.endAt)})`;
  return p.endAt ? `jamais mesuré sous ${target} °C` : "Donnée manquante";
}

/** Courbe mesurée en une ligne : « 12:00 75,0 °C → 12:30 41,0 °C (cellule) → 13:05 8,0 °C · sous 10 °C en 1 h 05 (à 13:05) ». */
export function coolingCurveText(curve: CurvePoint[], p: CoolingFields): string {
  const pts = sortCurve(curve)
    .map((x) => `${fmtTime(x.at)} ${c(x.temp)} °C${x.note ? ` (${x.note})` : ""}`)
    .join(" → ");
  return `${pts} · ${dangerExitText(p)}`;
}

/**
 * Température de départ peu élevée, dite pendant la saisie (tour 199) : sous l'objectif, l'écran annonçait « le chrono part
 * quand même », puis l'enregistrement était refusé (C01-498). `null` : rien à signaler.
 */
export function avisDepartRefroidissement(t: number, targetTemp: string): string | null {
  if (Number.isNaN(t) || t >= 63) return null;
  return t < Number(targetTemp)
    ? `Déjà sous ${degText(targetTemp)}\u00a0°C\u00a0: rien à refroidir. Vérifiez la température tapée.`
    : "Départ sous 63\u00a0°C\u00a0: le chrono part quand même de cette mesure (noté au registre).";
}

/** Remise en température : à 63 °C ou plus au départ, l'enregistrement est refusé ; l'écran le dit dès la saisie (tour 199). */
export const avisDepartRemise = (t: number): string | null =>
  t >= 63
    ? "Déjà à 63\u00a0°C ou plus\u00a0: choisissez « Température à cœur (chaud) », ou vérifiez la température tapée."
    : null;
