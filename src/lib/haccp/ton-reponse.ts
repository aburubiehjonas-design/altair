import { pluriel } from "@/lib/format/pluriel";

/**
 * Couleur du message après un enregistrement HACCP (tour 149). La saisie est bien gardée, mais si la réponse demande d'agir
 * (lot rappelé, date passée, hors plage, non conforme), le vert et sa coche disaient l'inverse : orange avec le triangle.
 * Pareil quand une partie n'est pas gardée (équipement ou poste retiré entre-temps) ou que la quantité dépasse la méthode (C01-381).
 */
export function tonReponse(status: "idle" | "success" | "error", message: string): "success" | "warning" | "danger" {
  if (status !== "success") return "danger";
  return /Attention, |non conforme|hors plage|non enregistré|au-dessus du conseillé/.test(message)
    ? "warning"
    : "success";
}

/** Mesures prises sans réseau (tour 153) : l'envoi annonce les écarts qu'il vient d'ouvrir, comme un relevé en ligne. */
export const suiteNonConforme = (n: number) =>
  n ? `, dont ${pluriel(n, "non conforme", "non conformes")} : action corrective ouverte` : "";
