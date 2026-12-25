import { clientIpFrom } from "@/lib/web/request-ip";
/**
 * Contexte de la requête Next.js en cours (adresse IP, navigateur), lu dans la mémoire de requête de Next.js (celle que
 * suit headers()) sans dépendre d'un appel asynchrone : utilisable depuis n'importe quel service. Hors requête (planificateur,
 * scripts, tests) : `inRequest` vaut false et les champs sont null. Journal d'audit (TRA-003).
 */
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

export type RequestMeta = {
  inRequest: boolean;
  ip: string | null;
  userAgent: string | null;
  assistance?: boolean;
  assistanceAdminId?: string | null;
};

/** Requêtes faites pendant une session d'assistance de l'administrateur ALTAIR (la requête est la clé : rien ne survit à sa fin). */
const assisted = new WeakMap<object, string>();

/** Marque la requête en cours comme faite en assistance (appelé par la session) : le journal d'audit l'indique (source « assistance »). */
export function markAssistanceRequest(adminId: string): void {
  try {
    const s = workUnitAsyncStorage.getStore() as { type?: string } | undefined;
    if (s && s.type === "request") assisted.set(s, adminId);
  } catch {
    /* hors requête */
  }
}

export function currentRequestMeta(): RequestMeta {
  try {
    const s = workUnitAsyncStorage.getStore() as
      { type?: string; headers?: { get(name: string): string | null } } | undefined;
    if (!s || s.type !== "request") return { inRequest: false, ip: null, userAgent: null };
    const h = s.headers;
    const ip = clientIpFrom(h?.get("x-forwarded-for")) || h?.get("x-real-ip")?.trim() || null;
    const ua = h?.get("user-agent")?.trim() || null;
    return {
      inRequest: true,
      ip: ip ? ip.slice(0, 64) : null,
      userAgent: ua ? ua.slice(0, 300) : null,
      assistance: assisted.has(s),
      assistanceAdminId: assisted.get(s) ?? null,
    };
  } catch {
    return { inRequest: false, ip: null, userAgent: null };
  }
}
