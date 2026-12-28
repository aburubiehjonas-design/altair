/** Fermeture du compte par son propriétaire : délai entre la demande et l'effacement (annulable). Module pur. */
export const CLOSURE_DAYS = 30;

/** Date d'effacement prévue pour une demande faite à `requestedAt`. */
export const closureDate = (requestedAt: Date) => new Date(requestedAt.getTime() + CLOSURE_DAYS * 86_400_000);
