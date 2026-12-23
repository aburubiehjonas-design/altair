/** Références d'erreur d'un refus d'accès, lues par l'écran d'erreur des modules (`ModuleError`). */
export const REFUS_DROIT = "ALTAIR_REFUS_DROIT";
export const REFUS_ETABLISSEMENT = "ALTAIR_REFUS_ETABLISSEMENT";

/** Le texte à montrer si l'erreur est un refus d'accès, sinon null (vraie panne). */
export function refusAcces(e: unknown): { titre: string; texte: string } | null {
  const digest = (e as { digest?: unknown } | null | undefined)?.digest;
  if (digest === REFUS_ETABLISSEMENT)
    return {
      titre: "Cette page appartient à un autre établissement",
      texte: "Votre compte n'y a pas accès. Demandez à la direction de vous l'ouvrir si besoin.",
    };
  if (digest === REFUS_DROIT)
    return {
      titre: "Accès réservé",
      texte: "Votre compte n'a pas le droit nécessaire. Demandez-le à la direction si vous en avez besoin.",
    };
  return null;
}
