export const ROUTE_POINTAGE = "/moi/pointer/envoi";
/** Au-delà, le réseau est tenu pour coupé. */
export const PUNCH_WAIT_MS = 12_000;
/** Réponses de la route. */
export type EnvoiPointage = { ok: boolean; message: string; panne?: true };
export type EnvoiGarde = { done: string[]; rejected: { id: string; message: string }[] };
