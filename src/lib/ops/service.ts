/**
 * Service du jour (v0.127) : règles pures, sans base de données.
 * - Attribution automatique depuis le planning : qui ouvre, qui ferme, qui est de service dans une équipe.
 * - Comptage de caisse en décimal (jamais de flottant) : billets et pièces, écart avec les espèces encaissées (pas de fond de caisse).
 * - Libellés du cahier de liaison et du registre des incidents.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { toDecimal } from "@/lib/finance";

/* ──────────────── Moments du service ──────────────── */

export const SERVICE_MOMENTS = [
  { code: "ouverture", label: "Ouverture" },
  { code: "service", label: "Pendant le service" },
  { code: "fermeture", label: "Fermeture" },
] as const;
export type ServiceMoment = (typeof SERVICE_MOMENTS)[number]["code"];
export const isMoment = (v: unknown): v is ServiceMoment => SERVICE_MOMENTS.some((m) => m.code === v);

/** Montant saisi à la française (« 150 », « 150,50 ») → chaîne décimale à 2 chiffres ; vide → null. Jamais de flottant. */
export function parseEuro(input: string | null | undefined, label: string): string | null {
  const s = typedNumber(input ?? "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new RangeError(`${label} : montant invalide (ex. 150,00)`);
  // Au-delà, la base refuse le nombre et l'écran répondait « Erreur technique » (audit du 23/12, tour 41).
  if (/^\d{10}/.test(s.replace(/^0+/, ""))) throw new RangeError(`${label} : montant trop grand.`);
  return toDecimal(s, label).toDecimalPlaces(2).toFixed(2);
}
