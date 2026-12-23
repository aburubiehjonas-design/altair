/**
 * Produits sans prix connu dans un brouillon préparé par ALTAIR (audit Achats du 21/12/2026, ACH100-03) : la ligne est gardée
 * à 0 € (le bon exige un prix), et le commentaire le dit pour que le prix soit saisi avant l'envoi, au lieu d'un 0 muet.
 */
import { pluriel } from "@/lib/format/pluriel";

export function unpricedNote(names: readonly string[]): string {
  if (!names.length) return "";
  const cut = (n: string) => (n.length > 60 ? `${n.slice(0, 59)}…` : n);
  const shown =
    names.slice(0, 5).map(cut).join(", ") + (names.length > 5 ? ` et ${pluriel(names.length - 5, "autre")}` : "");
  return ` Prix inconnu, à saisir avant l'envoi (0 € sur le bon sinon) : ${shown}.`;
}
