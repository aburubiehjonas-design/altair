/** Réponses de la route /moi/pointer/envoi. */
export type EnvoiPointage = { ok: boolean; message: string };
export type EnvoiGarde = { done: string[]; rejected: { id: string; message: string }[] };
