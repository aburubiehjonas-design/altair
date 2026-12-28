/**
 * INTERRUPTEUR de l'offre payante. `false` (demande du porteur du 28/12/2026) : l'inscription est ouverte sans paiement, et
 * rien ne parle de prix, ni sur le site, ni dans les comptes, ni dans l'administration. Personne n'est facturé, coupé ou
 * prévenu, même si un identifiant créancier est enregistré. Rien n'est supprimé.
 * ALTAIR_OFFRE_PAYANTE=1 la rend visible sans changer le code : les tests vérifient ainsi que le module fonctionne toujours.
 */
const OFFER_SHOWN: boolean = false;

export const offerShown = (): boolean =>
  OFFER_SHOWN || (typeof process !== "undefined" && process.env.ALTAIR_OFFRE_PAYANTE === "1");
