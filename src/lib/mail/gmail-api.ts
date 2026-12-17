/**
 * Gmail API (lecture seule, scope gmail.readonly) : liste des e-mails, e-mail complet, pièce jointe.
 * Documentation lue le 01/12/2026 : developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages (list, get,
 * attachments.get), guides/quotas (6 000 unités par minute et par utilisateur ; get au format full : 60 unités ; pièce jointe : 20).
 * Jamais appelée réellement depuis ALTAIR à cette date (application Google en mode test) : à confirmer au premier appel (K-269).
 * Analyse du format MIME de Gmail en fonctions pures (testées) ; aucun envoi, aucune modification de la boîte.
 */
export const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

export type GmailFetcher = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export class GmailError extends Error {
  constructor(
    message: string,
    readonly code: "revoked" | "retryable" | null = null,
  ) {
    super(message);
  }
}

export const defaultGmailFetcher: GmailFetcher = async (url, init) => {
  if (process.env.ALTAIR_GMAIL_TRANSPORT === "mock")
    throw new GmailError("Lecture Gmail désactivée dans cet environnement (mock).", "retryable");
  const r = await fetch(url, { headers: init?.headers, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

interface Part {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name?: string; value?: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: Part[];
}
export interface GmailRawMessage {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: Part;
}

export interface ParsedAttachment {
  partId: string;
  attachmentId: string | null;
  inlineData: string | null;
  fileName: string;
  mime: string;
  size: number;
}
export interface ParsedMessage {
  id: string;
  threadId: string | null;
  receivedAt: Date;
  fromName: string | null;
  fromEmail: string | null;
  to: string | null;
  subject: string | null;
  snippet: string | null;
  bodyText: string | null;
  attachments: ParsedAttachment[];
  labels: string[];
}

export const BODY_MAX_CHARS = 50_000;

/** base64url (Gmail) → octets. */
export const fromB64Url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => {
      const c = Number(n);
      return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : "";
    });

/** HTML → texte lisible (aucune balise conservée : le texte est affiché tel quel). */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/** « Jean Dupont <jean@x.fr> » → nom et adresse. */
export function parseAddress(v: string | null): { name: string | null; email: string | null } {
  if (!v) return { name: null, email: null };
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1]!.trim() || null, email: m[2]!.trim().toLowerCase() };
  const e = v.match(/[^\s<>"]+@[^\s<>"]+/);
  return { name: null, email: e ? e[0].toLowerCase() : null };
}

/** Analyse un e-mail renvoyé par messages.get (format full). null si l'identifiant manque. */
export function parseGmailMessage(m: GmailRawMessage): ParsedMessage | null {
  if (!m.id) return null;
  const headers = new Map<string, string>();
  for (const h of m.payload?.headers ?? [])
    if (h.name && typeof h.value === "string" && !headers.has(h.name.toLowerCase()))
      headers.set(h.name.toLowerCase(), h.value);
  const from = parseAddress(headers.get("from") ?? null);
  let plain: string | null = null,
    html: string | null = null;
  const attachments: ParsedAttachment[] = [];
  const walk = (p: Part, path: string) => {
    const mime = (p.mimeType ?? "").toLowerCase();
    const partId = p.partId ?? path;
    if (p.filename) {
      attachments.push({
        partId,
        attachmentId: p.body?.attachmentId ?? null,
        inlineData: p.body?.data ?? null,
        fileName: p.filename,
        mime,
        size: p.body?.size ?? 0,
      });
    } else if (mime === "text/plain" && p.body?.data && plain === null)
      plain = fromB64Url(p.body.data).toString("utf8");
    else if (mime === "text/html" && p.body?.data && html === null) html = fromB64Url(p.body.data).toString("utf8");
    (p.parts ?? []).forEach((c, i) => walk(c, `${path}.${i}`));
  };
  if (m.payload) walk(m.payload, "0");
  const text = plain ?? (html !== null ? htmlToText(html) : null);
  const ms = Number(m.internalDate);
  const date =
    Number.isFinite(ms) && ms > 0 ? new Date(ms) : new Date(Date.parse(headers.get("date") ?? "") || Date.now());
  return {
    id: m.id,
    threadId: m.threadId ?? null,
    receivedAt: date,
    fromName: from.name,
    fromEmail: from.email,
    to: headers.get("to")?.slice(0, 500) ?? null,
    subject: headers.get("subject")?.slice(0, 500) ?? null,
    snippet: m.snippet ? decodeEntities(m.snippet).slice(0, 500) : null,
    bodyText: text ? text.slice(0, BODY_MAX_CHARS) : null,
    attachments,
    labels: m.labelIds ?? [],
  };
}

async function call(f: GmailFetcher, token: string, url: string): Promise<Record<string, unknown>> {
  const r = await f(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }).catch((e) => {
    if (e instanceof GmailError) throw e;
    return null;
  });
  if (!r) throw new GmailError("Gmail injoignable depuis le serveur ALTAIR (réseau).", "retryable");
  if (r.status === 401) throw new GmailError("Accès Gmail refusé ou expiré : reliez à nouveau la boîte.", "revoked");
  if (r.status === 403)
    throw new GmailError(
      "Gmail refuse la lecture (droit non accordé, API Gmail non activée dans le projet Google, ou quota atteint).",
      "retryable",
    );
  if (r.status === 429 || r.status >= 500)
    throw new GmailError(`Gmail indisponible pour le moment (code ${r.status}).`, "retryable");
  if (!r.ok) throw new GmailError(`Gmail a refusé la demande (code ${r.status}).`);
  const body = await r.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body) || "error" in body) {
    throw new GmailError("Réponse Gmail illisible : la lecture sera retentée.", "retryable");
  }
  return body as Record<string, unknown>;
}

/** Identifiants des e-mails reçus après `afterSec` (secondes depuis 1970), hors discussions, au plus `max`. */
export async function listMessageIds(f: GmailFetcher, token: string, afterSec: number, max: number): Promise<string[]> {
  const ids: string[] = [];
  let page: string | null = null;
  for (let i = 0; i < 5 && ids.length < max; i++) {
    const q = new URLSearchParams({
      q: `after:${Math.floor(afterSec)} -in:chats`,
      maxResults: String(Math.min(100, max - ids.length)),
    });
    if (page) q.set("pageToken", page);
    const o = await call(f, token, `${GMAIL_API}/messages?${q}`);
    if (
      (o.messages !== undefined && !Array.isArray(o.messages)) ||
      (o.nextPageToken !== undefined && typeof o.nextPageToken !== "string")
    ) {
      throw new GmailError("Liste de messages Gmail illisible : la lecture sera retentée.", "retryable");
    }
    for (const m of o.messages ?? []) {
      if (!m || typeof m.id !== "string" || !m.id) {
        throw new GmailError("Identifiant de message Gmail manquant : la lecture sera retentée.", "retryable");
      }
      ids.push(m.id);
    }
    page = typeof o.nextPageToken === "string" ? o.nextPageToken : null;
    if (!page) break;
  }
  return ids.slice(0, max);
}

export async function getMessage(f: GmailFetcher, token: string, id: string): Promise<GmailRawMessage> {
  const message = await call(f, token, `${GMAIL_API}/messages/${encodeURIComponent(id)}?format=full`);
  if (message.id !== id) {
    throw new GmailError(
      "Le message reçu ne correspond pas au message demandé : la lecture sera retentée.",
      "retryable",
    );
  }
  return message as GmailRawMessage;
}

export async function getAttachment(
  f: GmailFetcher,
  token: string,
  messageId: string,
  attachmentId: string,
): Promise<Buffer> {
  const o = await call(
    f,
    token,
    `${GMAIL_API}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
  if (typeof o.data !== "string") throw new GmailError("Pièce jointe vide renvoyée par Gmail.");
  return fromB64Url(o.data);
}
