import { currentRequestMeta } from "@/lib/web/request-meta";

/**
 * Gestes réservés au restaurant lui-même (audit admin AA-04, v0.602) : pendant une assistance ALTAIR (« Se connecter » depuis
 * l'administration), rien qui crée un accès durable ou fait sortir toutes les données — inviter un membre, changer un rôle ou des
 * droits, donner un lien de mot de passe, créer ou changer l'accès Mon planning d'un salarié, télécharger tout le compte,
 * demander sa fermeture. Ni ce qui engage une personne ou suit son téléphone (C13-042) : signer, pointer, s'abonner à ses
 * alertes, ou parler en son nom depuis « Mon espace » (congé, acompte, justificatif, coordonnées, C13-050). L'administrateur garde tout le reste pour aider (lire, corriger, régler).
 */
export const ASSISTANCE_BLOCKED =
  "À faire par le restaurant lui-même : ce geste n'est pas possible pendant une assistance ALTAIR.";

/** Même règle, dite sur la page du compte : le compte est celui d'une personne, pas du restaurant. */
export const ASSISTANCE_OWN_ACCOUNT =
  "Seule la personne peut le changer, depuis son propre compte : ce n'est pas possible pendant une assistance ALTAIR.";

/** Vrai si la requête en cours vient d'une session d'assistance (marquée par la session, request-meta.ts). */
export function inAssistance(): boolean {
  return currentRequestMeta().assistance === true;
}

/** Lève l'erreur du service appelant (message lisible) si la requête vient d'une assistance. */
export function assertNotAssistance(make: (message: string) => Error): void {
  if (inAssistance()) throw make(ASSISTANCE_BLOCKED);
}

/**
 * Qui agit vraiment : la personne connectée ou, pendant une assistance, l'administrateur ALTAIR. À écrire dans les traces de
 * lecture (téléchargements, pages sensibles) : sinon un bulletin ouvert par ALTAIR s'affichait « Lu » par le salarié (C13-135).
 */
export function lecteurReel(ctx: { userId: string }): string | null {
  return inAssistance() ? (currentRequestMeta().assistanceAdminId ?? null) : ctx.userId;
}
