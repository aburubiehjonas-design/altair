/** Usages d'une photo d'étiquette et contrôle des dates tapées : règles sans calcul, chargées par les écrans (tour 236). */
export const TRACE_USAGES = [
  { code: "reception", label: "Réception" },
  { code: "ouverture", label: "Ouverture / entame" },
  { code: "production", label: "Utilisé en production" },
  { code: "decongelation", label: "Mis à décongeler" },
] as const;
export type TraceUsage = (typeof TRACE_USAGES)[number]["code"];
export const traceUsageLabel = (c: string) => TRACE_USAGES.find((u) => u.code === c)?.label ?? c;

/** Une date de livraison est conforme si la DLC n'est pas dépassée à la réception. */
export const dlcExpired = (dlc: string, onDate: string) => dlc < onDate;

/** Faute d'année (« 2062 » ou « 2006 » pour « 2026 ») : une DLC ou une DDM saisie est à moins de dix ans du jour (tour 20). */
export const DLC_TROP_LOIN = "Date à plus de 10 ans d'aujourd'hui : vérifiez l'année.";
export const dlcTropLoin = (day: string, now: Date = new Date()) =>
  Math.abs(Number(day.slice(0, 4)) - now.getUTCFullYear()) > 10;
