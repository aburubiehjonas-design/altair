/**
 * Réponses automatiques aux e-mails (v0.169, cahier des charges §14), règles MAIL-REPLY-001 à 003. Sans IA ni clé payante.
 *
 * - MAIL-REPLY-001 (quand) : un e-mail reçu reçoit un brouillon si un modèle actif a sa catégorie (tri de mail/classify.ts)
 *   et, si le modèle en a un, contient son mot (objet ou texte, sans accents ni majuscules). Jamais pour une adresse
 *   automatique (no-reply, mailer-daemon, notifications…), une liste de diffusion, la boîte elle-même, un e-mail de plus de
 *   7 jours, ni une deuxième fois dans la même conversation. Le premier modèle (par date de création) l'emporte.
 * - MAIL-REPLY-002 (texte) : champs remplacés : {prenom} (« Madame, Monsieur » pour une société ou un nom en majuscules), {expediteur}, {objet}, {etablissement}, {signature} ; un champ
 *   inconnu est laissé tel quel (visible à la relecture). Objet par défaut « Re: <objet> ».
 * - MAIL-REPLY-003 (envoi) : rien ne part sans le clic « Envoyer » d'une personne (mail.manage), après relecture et
 *   correction éventuelle ; envoi par la boîte d'envoi d'ALTAIR (Gmail lu en lecture seule). Démonstration : jamais envoyé.
 */
import type { MailCategory } from "./classify";

export const REPLY_FIELDS = [
  { key: "prenom", label: "Prénom de l'expéditeur (ou « Madame, Monsieur »)" },
  { key: "expediteur", label: "Nom de l'expéditeur" },
  { key: "objet", label: "Objet de l'e-mail reçu" },
  { key: "etablissement", label: "Nom de l'établissement" },
  { key: "signature", label: "Signature de la boîte d'envoi" },
] as const;

export const REPLY_PRESETS: readonly {
  code: string;
  name: string;
  category: MailCategory;
  keyword: string | null;
  subject: string;
  body: string;
}[] = [
  {
    code: "reservation",
    name: "Demande de réservation ou de groupe",
    category: "reservation",
    keyword: null,
    subject: "Re: {objet}",
    body: "Bonjour {prenom},\n\nMerci pour votre message et votre intérêt pour {etablissement}. Nous avons bien reçu votre demande et revenons vers vous très rapidement avec nos disponibilités et une proposition.\n\nPour aller plus vite, pouvez-vous nous préciser la date, l'heure, le nombre de personnes et un numéro de téléphone ?\n\nBien cordialement,\n{signature}",
  },
  {
    code: "facture",
    name: "Accusé de réception de facture",
    category: "facture",
    keyword: null,
    subject: "Re: {objet}",
    body: "Bonjour {prenom},\n\nNous accusons bonne réception de votre facture. Elle est transmise à notre service comptable pour règlement selon les conditions convenues.\n\nBien cordialement,\n{signature}",
  },
  {
    code: "devis",
    name: "Devis reçu",
    category: "devis",
    keyword: null,
    subject: "Re: {objet}",
    body: "Bonjour {prenom},\n\nMerci pour votre devis, bien reçu. Nous l'étudions et revenons vers vous rapidement.\n\nBien cordialement,\n{signature}",
  },
  {
    code: "commande",
    name: "Commande ou livraison",
    category: "commande",
    keyword: null,
    subject: "Re: {objet}",
    body: "Bonjour {prenom},\n\nMerci pour votre message concernant la commande, bien reçu. Nous revenons vers vous si nécessaire.\n\nBien cordialement,\n{signature}",
  },
];

/** Adresses automatiques auxquelles on ne répond jamais. */
const AUTO_SENDER =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|ne[-_.]?pas[-_.]?repondre|mailer[-_.]?daemon|postmaster|notifications?|alerts?|bounces?|newsletters?|news|info[-_.]?noreply|automated?)([-_.+].*)?@/i;
export const REPLY_MAX_AGE_DAYS = 7;

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export interface IncomingForReply {
  fromEmail: string | null;
  fromName: string | null;
  subject: string | null;
  bodyText: string | null;
  category: string;
  receivedAt: Date;
  mailbox: string;
}
export interface ReplyTemplateLike {
  category: string;
  keyword: string | null;
  active: boolean;
}

/** MAIL-REPLY-001 : peut-on préparer une réponse à cet e-mail (hors modèle) ? Raison sinon. */
export function replyBlocker(m: IncomingForReply, now: Date): string | null {
  const from = (m.fromEmail ?? "").trim().toLowerCase();
  if (!from || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) return "adresse de l'expéditeur illisible";
  if (from === m.mailbox.trim().toLowerCase()) return "e-mail envoyé par la boîte elle-même";
  if (AUTO_SENDER.test(from)) return "adresse automatique";
  if (/\b(unsubscribe|se desabonner|desinscri)/.test(norm(m.bodyText).slice(-3000))) return "liste de diffusion";
  if (now.getTime() - m.receivedAt.getTime() > REPLY_MAX_AGE_DAYS * 86_400_000) return "e-mail trop ancien";
  return null;
}

export function templateMatches(
  t: ReplyTemplateLike,
  m: Pick<IncomingForReply, "category" | "subject" | "bodyText">,
): boolean {
  if (!t.active || t.category !== m.category) return false;
  const k = norm(t.keyword).trim();
  return !k || norm(`${m.subject ?? ""} ${m.bodyText ?? ""}`).includes(k);
}

/** Prénom probable : premier mot du nom affiché s'il ressemble à un prénom, sinon « Madame, Monsieur ». */
const COMPANY =
  /\b(sarl|sas|sasu|sa|eurl|sci|snc|scop|gmbh|ltd|inc|llc|group|groupe|services?|service client|compta|comptabilite|facturation|equipe|team|support|contact|restaurant|hotel|societe|ets|etablissements?)\b/i;

export function firstNameOf(fromName: string | null): string {
  const clean = (fromName ?? "").replace(/["']/g, "").trim();
  // Nom de société ou de service (« Primeur SARL », « Service client ») : pas de prénom.
  if (COMPANY.test(clean.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) return "Madame, Monsieur";
  const w = clean.split(/\s+/)[0] ?? "";
  return /^[A-Za-zÀ-ÖØ-öø-ÿ-]{2,30}$/.test(w) && !/@/.test(w) && w.toUpperCase() !== w ? w : "Madame, Monsieur";
}

/** MAIL-REPLY-002 : texte du brouillon. */
export function renderReply(
  text: string,
  m: Pick<IncomingForReply, "fromName" | "fromEmail" | "subject">,
  ctx: { establishment: string; signature: string },
): string {
  const values: Record<string, string> = {
    prenom: firstNameOf(m.fromName),
    expediteur: (m.fromName ?? "").trim() || (m.fromEmail ?? ""),
    objet: (m.subject ?? "").replace(/^\s*((re|tr|fwd?)\s*:\s*)+/i, "").trim() || "votre message",
    etablissement: ctx.establishment,
    signature: ctx.signature,
  };
  return text.replace(/\{([a-z_]+)\}/g, (all, k: string) => values[k] ?? all);
}
