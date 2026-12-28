/** Retrouver un lot : produit déjà noté fini ou jeté, plus la peine de le chercher (tour 168). */
import { texteSortie, type SortieNotee } from "@/lib/services/haccp/haccp-sorties";

export function Sortie({ s }: { s: SortieNotee | undefined }) {
  const texte = texteSortie(s);
  return texte ? <p className="text-xs font-semibold text-muted">{texte[0]!.toUpperCase() + texte.slice(1)}</p> : null;
}
