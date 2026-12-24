/** « Combien de temps je peux tenir sans vendre ? » : solde ÷ charges d'un mois hors marchandises. Sans base ni réseau. */
import { D, Money, formatEUR } from "@/lib/finance";

/** `parMois` : charges hors marchandises de chaque mois entier lu, null si ce mois est incomplet. */
export function dureeSansVente(nom: string, solde: string, parMois: readonly (Money | null)[]): string {
  const lus = parMois.filter((m) => m !== null);
  const charges = lus.length && lus.length === parMois.length ? Money.sum(lus).div(lus.length) : null;
  if (!charges || charges.isZero() || charges.isNegative())
    return `${nom} : durée inconnue, il manque des charges ou des salaires sur les ${parMois.length} derniers mois.`;
  const s = Money.of(solde);
  if (s.isZero() || s.isNegative()) return `${nom} : le compte est déjà à sec.`;
  const mois = s.amount.div(charges.amount).toDecimalPlaces(1, D.ROUND_DOWN);
  const duree = mois.lt(1) ? "moins d'un mois" : `environ ${mois.toString().replace(".", ",")} mois`;
  return `${nom} : ${duree} sans aucune vente (${formatEUR(s)} en banque, ${formatEUR(charges.round())} de charges par mois hors marchandises).`;
}
