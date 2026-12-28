/**
 * État d'une ligne du registre de décongélation (C01-274). Le registre garde 90 jours : sans limite, chaque produit
 * servi depuis des semaines criait encore « à jeter », et le seul vraiment à jeter se perdait au milieu.
 */
export type EtatDecongelation =
  "annulee" | "fini" | "jete" | "a-jeter" | "dernier-jour" | "demain" | "en-cours" | "passee";
/** Produit noté fini ou jeté par l'équipe (tour 167). */
export type Sortie = "fini" | "jete";
type Ligne = { cancelledAt: Date | null; dlc: string; sortie?: Sortie | null };

const lendemain = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** `rappel` : premier jour encore rappelé à l'équipe (dernier jour ouvert), le même que l'accueil HACCP. */
export function etatDecongelation(r: Ligne, today: string, rappel: string): EtatDecongelation {
  if (r.cancelledAt) return "annulee";
  if (r.sortie) return r.sortie;
  if (r.dlc < rappel) return "passee";
  if (r.dlc < today) return "a-jeter";
  if (r.dlc === today) return "dernier-jour";
  return r.dlc === lendemain(today) ? "demain" : "en-cours";
}

/** À jeter d'abord, puis le dernier jour ; le reste garde l'ordre du registre. */
export function urgentsDAbord<T extends Ligne>(rows: readonly T[], today: string, rappel: string): T[] {
  const rang = (r: T) => {
    const e = etatDecongelation(r, today, rappel);
    return e === "a-jeter" ? 0 : e === "dernier-jour" ? 1 : 2;
  };
  return [...rows].sort((a, b) => rang(a) - rang(b));
}

/**
 * Badge de date d'une étiquette imprimée (C01-275). Un plat témoin gardé assez longtemps n'est pas un produit périmé : on
 * peut le jeter. Un produit entamé dont l'emballage porte une DDM reste consommable après sa date : aucun badge.
 */
export function badgeEtiquette(
  r: Ligne & { kind: string; originalDateKind: string | null },
  today: string,
  rappel: string,
): { t: string; tone: "danger" | "neutral" } | null {
  if (r.sortie && !r.cancelledAt) return { t: r.sortie === "jete" ? "Jeté" : "Fini", tone: "neutral" };
  if (r.kind === "ouverture" && r.originalDateKind === "ddm") return null;
  const e = etatDecongelation(r, today, rappel);
  if (e !== "a-jeter" && e !== "passee") return null;
  if (r.kind === "temoin") return { t: "Garde terminée", tone: "neutral" };
  return e === "a-jeter" ? { t: "DLC dépassée", tone: "danger" } : { t: "Date passée", tone: "neutral" };
}
