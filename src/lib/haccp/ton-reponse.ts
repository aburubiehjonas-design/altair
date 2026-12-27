/**
 * Couleur du message après un enregistrement HACCP (tour 149). La saisie est bien gardée, mais si la réponse demande d'agir
 * (lot rappelé, date passée, hors plage, non conforme), le vert et sa coche disaient l'inverse : orange avec le triangle.
 */
export function tonReponse(status: "idle" | "success" | "error", message: string): "success" | "warning" | "danger" {
  if (status !== "success") return "danger";
  return /Attention, |non conforme|hors plage/.test(message) ? "warning" : "success";
}
