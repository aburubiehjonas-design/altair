import { PIECES } from "./catalogue";
import { topicOf } from "@/lib/admin/registers";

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

/**
 * Contrôle noté à la main, encore valable et sans rapport : la pièce où le déposer. Le registre ne disait pas quoi faire du
 * papier laissé par le technicien, il fallait retrouver la bonne pièce dans Documents (C06-181).
 */
export function reportToDeposit(l: {
  kind: string;
  topic: string;
  state: string;
  last: { source: string; documentId: string | null } | null;
}): string | null {
  if (l.kind !== "controle" || l.state === "expired" || l.last?.source !== "saisie" || l.last.documentId) return null;
  const code = topicOf("controle", l.topic)?.checklistCode;
  return (code && PIECES.find((p) => p.source === "document" && p.slots.includes(code))?.code) || null;
}
