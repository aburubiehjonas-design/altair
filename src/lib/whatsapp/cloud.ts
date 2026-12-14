/**
 * WhatsApp Business Platform, API Cloud de Meta (v0.447). Documentation officielle relue le 14/12/2026 :
 * - modèles : GET https://graph.facebook.com/v23.0/{WABA_ID}/message_templates?fields=name,language,status,category,components,parameter_format
 *   (pagination paging.next) ;
 * - envoi : POST https://graph.facebook.com/v23.0/{PHONE_NUMBER_ID}/messages, en-tête Authorization: Bearer <jeton>, corps
 *   { messaging_product: "whatsapp", recipient_type: "individual", to, type: "template", template: { name, language: { code },
 *   components: [{ type: "body", parameters: [{ type: "text", text } | { type: "text", parameter_name, text }] }] } } ;
 *   réponse messages[].id (« accepté », la remise réelle arrive par webhook, non branché ici).
 * Tarif : chaque message modèle « marketing » est facturé par Meta au restaurant (tarif du pays du destinataire).
 * Aucun appel pendant les tests (transport simulé obligatoire).
 */
import { mapTemplate, type WaTemplate } from "./rules";

export const GRAPH = "https://graph.facebook.com/v23.0";

export type WaFetcher = (url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }) => Promise<{ status: number; text(): Promise<string> }>;

export class WhatsappError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly retryable = false) { super(message); }
}

export function defaultWaFetcher(): WaFetcher {
  if (process.env.VITEST || process.env.ALTAIR_ENV === "test") throw new Error("Appel réseau vers Meta interdit pendant les tests : passez un transport simulé.");
  return async (url, init) => {
    const r = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: AbortSignal.timeout(20_000), cache: "no-store" });
    return { status: r.status, text: () => r.text() };
  };
}

const ID_RE = /^\d{5,25}$/;
export const isMetaId = (v: string) => ID_RE.test(v);

/** Message lisible selon la réponse d'erreur de Meta (jamais le jeton). */
export function classifyWaError(status: number, body: string): WhatsappError {
  let code = 0, msg = "";
  try { const e = (JSON.parse(body) as { error?: { code?: number; message?: string } }).error; code = e?.code ?? 0; msg = e?.message ?? ""; } catch { /* corps non JSON */ }
  if (status === 401 || code === 190) return new WhatsappError("Jeton WhatsApp refusé ou expiré : collez un nouveau jeton.", status);
  if (code === 131030 || /not in allowed list/i.test(msg)) return new WhatsappError("Numéro non autorisé : en mode test, Meta n'accepte que les numéros ajoutés à la liste du compte.", status);
  if (code === 131026) return new WhatsappError("Message non remis : ce numéro n'utilise pas WhatsApp.", status);
  if (code === 132001) return new WhatsappError("Modèle introuvable ou pas encore validé par Meta.", status);
  if (code === 131047 || code === 131049) return new WhatsappError("Meta a retenu le message (règles d'envoi des messages promotionnels).", status);
  if (code === 4 || code === 80007 || code === 130429 || status === 429) return new WhatsappError("Trop d'envois d'un coup : nouvel essai plus tard.", status, true);
  if (status === 403 || code === 10 || code === 200) return new WhatsappError("Accès refusé par Meta : vérifiez les droits du jeton (whatsapp_business_messaging et management).", status);
  if (status >= 500) return new WhatsappError("Meta ne répond pas correctement pour le moment.", status, true);
  return new WhatsappError(`Envoi refusé par Meta (code ${code || status}).`, status);
}

async function call(f: WaFetcher, token: string, method: "GET" | "POST", url: string, body?: unknown) {
  let res;
  try { res = await f(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new WhatsappError("Meta injoignable depuis le serveur ALTAIR (réseau).", null, true); }
  const text = await res.text();
  if (res.status < 200 || res.status >= 300) throw classifyWaError(res.status, text);
  try { return (text ? JSON.parse(text) : {}) as Record<string, unknown>; } catch { throw new WhatsappError("Réponse illisible de Meta."); }
}

/** Modèles du compte WhatsApp Business (toutes langues et tous états). */
export async function listTemplates(token: string, wabaId: string, f: WaFetcher = defaultWaFetcher()): Promise<WaTemplate[]> {
  if (!isMetaId(wabaId)) throw new WhatsappError("Identifiant du compte WhatsApp Business invalide (chiffres seulement).");
  const out: WaTemplate[] = [];
  let url: string | null = `${GRAPH}/${wabaId}/message_templates?fields=name,language,status,category,components,parameter_format&limit=100`;
  for (let i = 0; url && i < 5; i++) {
    const o = await call(f, token, "GET", url);
    for (const t of Array.isArray(o.data) ? (o.data as Record<string, unknown>[]) : []) { const m = mapTemplate(t); if (m) out.push(m); }
    const next = (o.paging as { next?: unknown } | undefined)?.next;
    url = typeof next === "string" && next.startsWith(`${GRAPH}/`) ? next : null;
  }
  return out;
}

/** Envoie un message modèle ; renvoie l'identifiant du message accepté par Meta. */
export async function sendTemplate(token: string, phoneNumberId: string, payload: Record<string, unknown>, f: WaFetcher = defaultWaFetcher()): Promise<string> {
  if (!isMetaId(phoneNumberId)) throw new WhatsappError("Identifiant du numéro WhatsApp invalide (chiffres seulement).");
  const o = await call(f, token, "POST", `${GRAPH}/${phoneNumberId}/messages`, payload);
  const id = Array.isArray(o.messages) ? (o.messages[0] as { id?: unknown } | undefined)?.id : null;
  if (typeof id !== "string" || !id) throw new WhatsappError("Réponse inattendue de Meta après l'envoi.");
  return id;
}
