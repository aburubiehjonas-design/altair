/**
 * Appels à l'API Stripe, sans dépendance : formulaire encodé, réponse JSON, délai court.
 * Documentation : https://docs.stripe.com/api (relue le 21/12/2026, version fixée ci-dessous).
 *
 * Clés sur le serveur seulement (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`), jamais dans le dépôt ni dans une page.
 * Sans clé, le paiement est « pas encore ouvert » : aucun appel ne part et aucun compte n'est coupé.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "@/lib/errors";

const API = "https://api.stripe.com/v1";
/** Version figée : une évolution de Stripe ne change pas le format reçu sans une relecture de ce fichier. */
export const STRIPE_API_VERSION = "2026-12-16.endive";

type Env = Record<string, string | undefined>;
export const stripeKey = (env: Env = process.env): string | null => env.STRIPE_SECRET_KEY?.trim() || null;
export const webhookSecret = (env: Env = process.env): string | null => env.STRIPE_WEBHOOK_SECRET?.trim() || null;
/** Le paiement est ouvert quand les deux clés sont là : sans la seconde, un paiement ne serait jamais enregistré. */
export const paymentReady = (env: Env = process.env): boolean => !!stripeKey(env) && !!webhookSecret(env);

export class StripeError extends DomainError {
  constructor(
    message: string,
    readonly status: number,
    readonly stripeCode: string | null = null,
  ) {
    super(message);
  }
}

type Param = string | number | boolean | null | undefined | Param[] | { [k: string]: Param };

/** Paramètres imbriqués au format attendu par Stripe : `items[0][price]=…`. Une valeur vide ("") efface le champ. */
export function encodeForm(params: Record<string, Param>): URLSearchParams {
  const out = new URLSearchParams();
  const walk = (key: string, v: Param) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(`${key}[${i}]`, x));
    else if (typeof v === "object") for (const [k, x] of Object.entries(v)) walk(`${key}[${k}]`, x);
    else out.append(key, String(v));
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return out;
}

export async function stripeRequest<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, Param> = {},
  opts: { idempotencyKey?: string; timeoutMs?: number } = {},
): Promise<T> {
  const key = stripeKey();
  if (!key) throw new StripeError("Le paiement en ligne n'est pas encore ouvert.", 0, "not_configured");
  const form = encodeForm(params);
  const query = method === "GET" && form.size ? `?${form}` : "";
  let res: Response;
  try {
    res = await fetch(`${API}${path}${query}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        "Stripe-Version": STRIPE_API_VERSION,
        ...(method === "GET" ? {} : { "Content-Type": "application/x-www-form-urlencoded" }),
        ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
      },
      ...(method === "GET" ? {} : { body: form.toString() }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      cache: "no-store",
    });
  } catch {
    throw new StripeError("Le service de paiement ne répond pas. Réessayez dans quelques minutes.", 0, "network");
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { code?: string; type?: string } }) | null;
  if (!res.ok || !body) {
    const code = body?.error?.code ?? body?.error?.type ?? null;
    // Le détail reste au journal du serveur ; jamais la clé ni les paramètres envoyés.
    // Objet absent (404) ou paiement refusé par la banque (402) : réponses attendues, pas des pannes.
    const log = res.status === 404 || res.status === 402 ? console.warn : console.error;
    log(`[stripe] ${method} ${path.split("/")[1]} : ${res.status} ${code ?? ""}`);
    throw new StripeError("Le service de paiement a refusé la demande. Rien n'a été modifié.", res.status, code);
  }
  return body;
}

/** Écart d'horloge accepté entre Stripe et le serveur, en secondes (valeur conseillée par Stripe). */
const TOLERANCE_S = 300;

/** Vérifie l'en-tête `Stripe-Signature` : « t=<secondes>,v1=<empreinte>[,v1=<empreinte>] » sur `t.corps`. */
export function verifyWebhook(payload: string, header: string | null, secret: string, now: Date = new Date()): boolean {
  let t: string | null = null;
  const signatures: string[] = [];
  for (const part of (header ?? "").split(",")) {
    const i = part.indexOf("=");
    const k = part.slice(0, i).trim();
    if (k === "t") t = part.slice(i + 1).trim();
    else if (k === "v1") signatures.push(part.slice(i + 1).trim());
  }
  if (!t || !/^\d{1,12}$/.test(t) || Math.abs(now.getTime() / 1000 - Number(t)) > TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  return signatures.some((s) => /^[0-9a-f]{64}$/i.test(s) && timingSafeEqual(Buffer.from(s, "hex"), expected));
}
