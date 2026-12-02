/**
 * Contexte de la requête Next.js en cours (adresse IP, navigateur), lu dans la mémoire de requête de Next.js (celle que
 * suit headers()) sans dépendre d'un appel asynchrone : utilisable depuis n'importe quel service. Hors requête (planificateur,
 * scripts, tests) : `inRequest` vaut false et les champs sont null. Journal d'audit (TRA-003).
 */
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

export type RequestMeta = { inRequest: boolean; ip: string | null; userAgent: string | null };

export function currentRequestMeta(): RequestMeta {
  try {
    const s = workUnitAsyncStorage.getStore() as { type?: string; headers?: { get(name: string): string | null } } | undefined;
    if (!s || s.type !== "request") return { inRequest: false, ip: null, userAgent: null };
    const h = s.headers;
    const ip = h?.get("x-forwarded-for")?.split(",")[0]?.trim() || h?.get("x-real-ip")?.trim() || null;
    const ua = h?.get("user-agent")?.trim() || null;
    return { inRequest: true, ip: ip ? ip.slice(0, 64) : null, userAgent: ua ? ua.slice(0, 300) : null };
  } catch {
    return { inRequest: false, ip: null, userAgent: null };
  }
}
