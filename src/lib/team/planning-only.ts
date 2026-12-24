/** Compte « Mon planning seulement » : pages ouvertes, et page équivalente quand un lien vise le reste d'ALTAIR. Module pur. */

/** Application salarié « Mon planning » (v0.235). */
export const PLANNING_APP = "/mon-planning";
/** Pointage du salarié depuis son téléphone (QR code de la borne ou pointage direct). */
export const PHONE_PUNCH = "/moi/pointer";
/** « /idees » (v0.800) : tout compte, même « Mon planning » seul, peut écrire à l'équipe ALTAIR. */
/** « /notifications/ouvrir » : retour après connexion vers la page d'une alerte ; sans lui, la connexion menait à l'accueil. */
const OPEN = [PLANNING_APP, PHONE_PUNCH, "/idees", "/notifications/ouvrir"] as const;
/** Même contenu dans « Mon espace » : le lien d'un e-mail ou d'une notification ne mène plus au planning par défaut. */
const SAME_PAGE: Record<string, string> = {
  "/notifications": "/mon-planning/notifications",
  "/notifications/preferences": "/mon-planning/notifications/reglages",
  // « Changez votre mot de passe dans Mon compte » (nouvelle connexion) ouvrait Moi, où il n'y a que la fiche.
  "/profil": "/mon-planning/compte",
  "/profil/appareils": "/mon-planning/compte/appareils",
  "/aide": "/mon-planning/aide",
  "/moi/profil": "/mon-planning/moi",
};
/** Sujets de notification utiles à ce compte. */
export const PLANNING_ONLY_TOPICS = ["planning", "absences", "documents_rh", "idees", "securite", "systeme"] as const;

/** Page à ouvrir pour ce chemin (lui-même s'il est ouvert à ce compte), ou null s'il n'a pas d'équivalent. */
export function planningOnlyPath(path: string): string | null {
  if (OPEN.some((p) => path === p || path.startsWith(`${p}/`))) return path;
  return SAME_PAGE[path] ?? null;
}
