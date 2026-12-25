export { ROUTE_POINTAGE, type EnvoiGarde } from "@/lib/web/pointages-gardes";
/** Au-delà, le réseau est tenu pour coupé. */
export const PUNCH_WAIT_MS = 12_000;
/** Réponses de la route. */
export type EnvoiPointage = { ok: boolean; message: string; panne?: true };
