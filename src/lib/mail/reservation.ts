/** Réservation d'un e-mail pendant son envoi : passé ce délai (serveur arrêté en plein envoi), il redevient envoyable. */
export const CLAIM_MIN = 60;
/** Une passe s'arrête au bout de ce temps : au-delà, ses e-mails réservés ne partent plus. */
export const PASSE_MIN = CLAIM_MIN / 2;
