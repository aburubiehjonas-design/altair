/** Ce que la personne connectée peut faire d'une pièce de contrôle (fonction pure). */
export interface PieceToHandle {
  source: string;
  href: string;
  docs: readonly unknown[];
  undated?: unknown;
}

/**
 * Bouton d'une pièce manquante ou à vérifier. Sans le droit de déposer, « Déposer » menait à une page sans formulaire
 * (C06-177) : on ouvre ce qui existe, et rien n'est proposé pour une pièce qui manque.
 */
export function pieceAction(x: PieceToHandle, can: { deposit: boolean; postings: boolean }): string | null {
  if (x.source === "affichage") return can.postings ? "Préparer" : "Ouvrir";
  if (x.source !== "document" || x.href.startsWith("/administratif/securite")) return "Ouvrir";
  if (!can.deposit) return x.docs.length ? "Ouvrir" : null;
  if (!x.docs.length) return "Déposer";
  return x.undated ? "Dater" : "Renouveler";
}
