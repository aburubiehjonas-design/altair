/**
 * Dossier HACCP refusé, période trop longue ou trop chargée : la même période coupée en morceaux prêts à télécharger (appli
 * HACCP, tour 179). Le refus disait « découpez la période », et il fallait calculer les dates soi-même, devant l'inspecteur.
 */
import type { Period } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";

/** Au-delà, un premier découpage suffit rarement et la liste ne se lit plus. */
const MORCEAUX_MAX = 12;

const jours = (p: Period) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000) + 1;

/**
 * Morceaux qui se suivent sans trou ni jour en double. Trop longue : un an chacun. Trop chargée : trois mois, puis un mois, puis
 * la moitié. Vide si la période ne se coupe plus, ou si elle donnerait trop de morceaux.
 */
export function decouperPeriode(p: Period, motif: "longue" | "trop"): Period[] {
  const n = jours(p);
  if (!(n > 1)) return [];
  const mois = motif === "longue" ? 12 : n > 93 ? 3 : n > 31 ? 1 : 0;
  const debuts = [p.from];
  if (mois)
    for (let i = 1; debuts.length <= MORCEAUX_MAX; i++) {
      const d = addMonthsClamped(p.from, i * mois);
      if (d > p.to) break;
      debuts.push(d);
    }
  else debuts.push(addDaysIso(p.from, Math.ceil(n / 2)));
  if (debuts.length < 2 || debuts.length > MORCEAUX_MAX) return [];
  return debuts.map((from, i) => ({ from, to: debuts[i + 1] ? addDaysIso(debuts[i + 1]!, -1) : p.to }));
}
