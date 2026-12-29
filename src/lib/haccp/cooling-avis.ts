/** Refroidissement et remise en température : ce que l'écran dit pendant la saisie, sans le calcul du registre (tour 236). */
const c = (v: string) => v.replace(".", ",");
/** « 10.0 » → « 10 », « 2.5 » → « 2,5 » (température de consigne). */
export const degText = (v: string) => c(v.replace(/\.0$/, ""));
/** « 6.00 » → « 6 », « 4.50 » → « 4,5 » (sans toucher aux entiers). */
export const kgText = (v: string) => c(v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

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
