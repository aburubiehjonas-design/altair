/**
 * WhatsApp (v0.445, Marketing › WhatsApp) : règles pures, sans base ni réseau.
 * - Gratuit : liens officiels « click to chat » https://wa.me/<numéro> et https://wa.me/?text=<message> (partage).
 * - Payant (Meta) : messages « modèle » validés par Meta, envoyés par l'API Cloud du restaurant ; plafond mensuel.
 */

/** Numéro saisi (06…, +33 6…, 0033…) → format international sans « + » (33612345678), ou null s'il est invalide. */
export function waNumber(raw: string | null | undefined, defaultCountry = "33"): string | null {
  if (!raw) return null;
  let v = raw.trim().replace(/[\s.\-()/]/g, "");
  if (v.startsWith("+")) v = v.slice(1);
  else if (v.startsWith("00")) v = v.slice(2);
  else if (/^0[1-9]\d{8}$/.test(v)) v = defaultCountry + v.slice(1);
  if (!/^[1-9]\d{7,14}$/.test(v)) return null;
  return v;
}

/** Lien gratuit pour écrire au restaurant sur WhatsApp. */
export const waChatUrl = (number: string) => `https://wa.me/${number}`;
/** Lien gratuit qui ouvre WhatsApp avec le message prêt (le restaurant choisit ensuite sa chaîne, sa liste ou ses contacts). */
export const waShareUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

export const WA_TEXT_MAX = 1000;

/** Annonce prête à partager : texte + lien de réservation (si la page est ouverte). */
export function announcement(o: { text: string; bookingUrl?: string | null }): string {
  const t = o.text.trim().slice(0, WA_TEXT_MAX);
  return o.bookingUrl ? `${t}\n\nRéserver : ${o.bookingUrl}` : t;
}

/* ───────── Modèles validés par Meta (envoi automatique) ───────── */

export interface WaTemplate {
  name: string;
  language: string;
  category: string;
  status: string;
  /** Texte du corps, avec {{1}} ou {{nom}}. */
  body: string;
  format: "positional" | "named";
  /** Variables du corps dans l'ordre d'apparition (sans doublon). */
  variables: string[];
}

const VAR_RE = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi;

/** Variables du corps (« 1 », « 2 »… ou noms), dans l'ordre et sans doublon. */
export function bodyVariables(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(VAR_RE)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** Modèle renvoyé par Meta → modèle ALTAIR (null : sans corps lisible). */
export function mapTemplate(o: Record<string, unknown>): WaTemplate | null {
  const name = typeof o.name === "string" ? o.name : null;
  const language = typeof o.language === "string" ? o.language : null;
  if (!name || !language) return null;
  const comps = Array.isArray(o.components) ? (o.components as Record<string, unknown>[]) : [];
  const body = comps.find((c) => String(c.type ?? "").toUpperCase() === "BODY");
  const text = typeof body?.text === "string" ? body.text : null;
  if (!text) return null;
  const variables = bodyVariables(text);
  const format = o.parameter_format === "NAMED" || variables.some((v) => !/^\d+$/.test(v)) ? "named" : "positional";
  if (format === "positional") variables.sort((a, b) => Number(a) - Number(b));
  return { name, language, category: String(o.category ?? ""), status: String(o.status ?? ""), body: text, format, variables };
}

/** Seuls les modèles validés et faits pour la promotion ou l'information servent aux annonces. */
export const usableTemplate = (t: WaTemplate) => t.status === "APPROVED" && (t.category === "MARKETING" || t.category === "UTILITY");

/** Valeur spéciale d'une variable : remplacée par le prénom du client (ou « » si inconnu). */
export const FIRST_NAME = "{prenom}";

/** Valeurs des variables pour un client donné (prénom remplacé), tronquées à la limite de Meta. */
export function paramsFor(values: readonly string[], firstName: string | null): string[] {
  return values.map((v) => (v === FIRST_NAME ? (firstName?.trim() || "") : v).slice(0, 1024));
}

/** Aperçu du message pour un client. */
export function preview(t: Pick<WaTemplate, "body" | "variables">, values: readonly string[], firstName: string | null): string {
  const p = paramsFor(values, firstName);
  return t.body.replace(VAR_RE, (_, v: string) => p[t.variables.indexOf(v)] ?? "");
}

/** Corps de la requête Cloud API (POST /<PHONE_NUMBER_ID>/messages), paramètres positionnels ou nommés. */
export function templatePayload(o: { to: string; template: string; language: string; format: "positional" | "named"; variables: readonly string[]; params: readonly string[] }) {
  const parameters = o.params.map((text, i) => (o.format === "named" ? { type: "text", parameter_name: o.variables[i], text } : { type: "text", text }));
  return {
    messaging_product: "whatsapp", recipient_type: "individual", to: o.to, type: "template",
    template: { name: o.template, language: { code: o.language }, ...(parameters.length ? { components: [{ type: "body", parameters }] } : {}) },
  };
}

/** Combien de messages peuvent encore partir ce mois-ci (jamais négatif). */
export const capLeft = (cap: number, usedThisMonth: number) => Math.max(0, cap - usedThisMonth);

