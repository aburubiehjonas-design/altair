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

/** « 1 relevé enregistré, conforme », et non « tous conformes » ; « dont 1 hors plage » seulement s'il y en a d'autres (tour 194). */
export function phraseReleves(n: number, horsPlage: number, prevenus: boolean, dejaRecus = false): string {
  if (!n) return dejaRecus ? "Relevés déjà enregistrés." : "Aucun relevé enregistré.";
  const tout = horsPlage === n ? (n > 1 ? "tous " : "") : `dont ${horsPlage} `;
  const suite = horsPlage
    ? `${tout}hors plage : action corrective ouverte${prevenus ? " et responsables prévenus" : ""}`
    : n > 1
      ? "tous conformes"
      : "conforme";
  return `${pluriel(n, "relevé enregistré")}, ${suite}.`;
}
