/**
 * Mercuriales reçues par e-mail (v0.694, demande de Jonas du 20/12/2026) : règles pures, sans base ni réseau.
 *
 * Chaque groupe d'établissements (ou établissement) a son adresse, un alias de la boîte Gmail d'ALTAIR :
 * « <boite>+m-<jeton>@gmail.com ». Gmail livre tous les alias dans la même boîte ; ALTAIR retrouve le destinataire par le jeton.
 */
import { randomBytes } from "node:crypto";
import { D } from "@/lib/finance";

/** Préfixe de l'alias : « +m-<jeton> ». */
export const INBOX_ALIAS_PREFIX = "m-";
/** Jeton : 8 caractères minuscules et chiffres (environ 2,8 × 10¹² possibilités), impossible à deviner d'un autre restaurant. */
export const INBOX_TOKEN_LENGTH = 8;
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** Écart au-delà duquel un prix lu n'est pas appliqué seul (erreur de lecture probable) : il reste à vérifier. */
export const AUTO_APPLY_MAX_VARIATION_PCT = "30";
/** Jours relus dans la boîte à chaque passage (un e-mail déjà traité est reconnu par son identifiant). */
export const INBOX_LOOKBACK_DAYS = 3;
/** Taille maximale d'une pièce jointe lue (même limite que l'import à la main). */
export const INBOX_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export function newInboxToken(): string {
  const bytes = randomBytes(INBOX_TOKEN_LENGTH);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** Adresse de réception : alias de la boîte d'ALTAIR (« boite+m-jeton@domaine »), ou null si la boîte est inconnue. */
export function inboxAddress(boxAddress: string | null | undefined, token: string): string | null {
  const m = /^([^@+\s]+)(?:\+[^@\s]*)?@([^@\s]+)$/.exec((boxAddress ?? "").trim());
  if (!m) return null;
  return `${m[1]}+${INBOX_ALIAS_PREFIX}${token}@${m[2]!.toLowerCase()}`;
}

/** Jetons trouvés dans les destinataires d'un e-mail (À, Cc, Delivered-To), sans doublon. */
export function tokensFromRecipients(addresses: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  const re = new RegExp(`\\+${INBOX_ALIAS_PREFIX}([a-z0-9]{${INBOX_TOKEN_LENGTH}})@`, "gi");
  for (const a of addresses) for (const m of (a ?? "").matchAll(re)) out.add(m[1]!.toLowerCase());
  return [...out];
}

export type PriceListFileKind = "scan" | "table";
export interface MailAttachment {
  fileName: string;
  mime: string;
  size: number;
}

/** Type de mercuriale lisible : photo ou PDF (lecture du texte), ou tableau (Excel, CSV). null : pièce ignorée. */
export function attachmentKind(a: Pick<MailAttachment, "fileName" | "mime">): PriceListFileKind | null {
  const ext = a.fileName.split(".").pop()?.toLowerCase() ?? "";
  const mime = a.mime.toLowerCase();
  if (["pdf", "jpg", "jpeg", "png", "webp"].includes(ext) || /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime))
    return "scan";
  if (["xlsx", "csv", "txt"].includes(ext)) return "table";
  if (/spreadsheetml|text\/csv/.test(mime)) return "table";
  return null;
}

/** Pièces lues au plus par e-mail (photos de plusieurs pages, une mercuriale par famille). */
export const INBOX_MAX_FILES = 6;
const isImage = (a: Pick<MailAttachment, "mime">) => a.mime.toLowerCase().startsWith("image/");

/**
 * Pièces jointes à lire, rangées par sorte : les tableaux d'abord (plus fiables qu'une lecture de PDF), puis les PDF, puis les
 * photos ; les petites images (logos, signatures de moins de 20 Ko) sont ignorées. Une sorte ne sert que si la précédente n'a
 * rien donné : le même tarif joint en Excel et en PDF n'est lu qu'une fois. Un tableau joint en Excel et en CSV aussi.
 */
export function priceListAttachments<T extends MailAttachment>(list: T[]): T[][] {
  const ranks: T[][] = [[], [], []];
  const tables = new Set<string>();
  for (const a of list) {
    const kind = attachmentKind(a);
    if (!kind || a.size <= 0 || a.size > INBOX_MAX_ATTACHMENT_BYTES || (isImage(a) && a.size < 20_000)) continue;
    if (kind === "table") {
      const base = a.fileName.replace(/\.[^.]*$/, "").toLowerCase();
      if (tables.has(base)) continue;
      tables.add(base);
      ranks[0]!.push(a);
    } else ranks[/pdf/i.test(a.mime) || /\.pdf$/i.test(a.fileName) ? 1 : 2]!.push(a);
  }
  return ranks.filter((r) => r.length).map((r) => r.slice(0, INBOX_MAX_FILES));
}

/** Pièce illisible qui ressemble à une mercuriale : un tableau, un PDF ou une vraie photo, pas l'image d'une signature. */
export const looksLikePriceList = (a: MailAttachment) => !isImage(a) || a.size >= 100_000;

/** Pièce d'une sorte lisible mais au-dessus de la limite de poids. */
export const tooHeavyPriceList = (a: MailAttachment) =>
  a.size > INBOX_MAX_ATTACHMENT_BYTES && attachmentKind(a) !== null;

/** Adresse e-mail seule, en minuscules (« Pêcherie Martin <commandes@peche.fr> » → « commandes@peche.fr »). */
export function bareEmail(s: string | null | undefined): string | null {
  const t = (s ?? "").slice(0, 1000);
  // L'adresse entre chevrons d'abord : « "commandes@fournisseur.fr" <x@autre.fr> » vient de autre.fr, le nom se tape librement.
  const m = /<([^\s<>"]+@[^\s<>"]+)>\s*$/.exec(t) ?? /([^\s<>"]+@[^\s<>"]+)/.exec(t);
  return m ? m[1]!.toLowerCase() : null;
}

/** Domaine d'une adresse, sauf les messageries grand public (un fournisseur sur gmail.com ne se reconnaît pas au domaine). */
const PUBLIC_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "hotmail.fr",
  "outlook.com",
  "outlook.fr",
  "live.fr",
  "yahoo.fr",
  "yahoo.com",
  "orange.fr",
  "wanadoo.fr",
  "free.fr",
  "sfr.fr",
  "laposte.net",
  "icloud.com",
]);
export function companyDomain(email: string | null): string | null {
  const d = email?.split("@")[1]?.toLowerCase() ?? null;
  return d && !PUBLIC_DOMAINS.has(d) ? d : null;
}

/**
 * Fournisseur d'après l'expéditeur : même adresse que la fiche (e-mail ou boîte des commandes), sinon même domaine d'entreprise
 * s'il n'y a qu'un fournisseur sur ce domaine. null : à reconnaître autrement (nom dans le fichier).
 */
export function supplierFromSender<T extends { id: string; email: string | null; orderEmail: string | null }>(
  suppliers: T[],
  from: string | null,
): T | null {
  const addr = bareEmail(from);
  if (!addr) return null;
  const same = suppliers.filter((s) => [s.email, s.orderEmail].some((e) => bareEmail(e) === addr));
  if (same.length === 1) return same[0]!;
  if (same.length > 1) return null;
  const dom = companyDomain(addr);
  if (!dom) return null;
  const byDomain = suppliers.filter((s) => [s.email, s.orderEmail].some((e) => companyDomain(bareEmail(e)) === dom));
  return byDomain.length === 1 ? byDomain[0]! : null;
}

export type AutoDecision =
  "appliquer" | "non_reconnu" | "prix_illisible" | "ecart" | "sans_colis" | "unite" | "nouveau" | "non_verifie";

/**
 * Ligne lue appliquée seule ? Oui si le produit est reconnu, le prix lisible et l'écart avec le dernier prix connu d'au plus
 * AUTO_APPLY_MAX_VARIATION_PCT (une erreur de lecture ou de colis donne souvent ×10 ou ÷10). Un produit sans prix connu
 * (premier prix) est appliqué. Le reste attend une vérification.
 */
export function autoDecision(l: {
  status: string;
  itemId: string | null;
  newPrice: string | null;
  variation: string | null;
  /** false : expéditeur non authentifié ou fournisseur reconnu seulement au contenu (voir `senderAuthenticated`). */
  trusted?: boolean;
}): AutoDecision {
  if (l.status === "non_reconnu" || !l.itemId) return "non_reconnu";
  if (l.status === "prix_illisible" || !l.newPrice) return "prix_illisible";
  if (l.status === "sans_colis") return "sans_colis";
  // Prix au carton d'un produit suivi au kilo : jamais appliqué seul (C03-220).
  if (l.status === "unite_differente") return "unite";
  // Audit sécurité du 21/12/2026 : rien ne s'applique seul si l'expéditeur n'est pas le fournisseur, prouvé par Gmail.
  if (l.status === "identique") return "appliquer"; // prix inchangé : rien n'est écrit
  if (l.trusted === false) return "non_verifie";
  if (l.status === "nouveau") return "appliquer";
  if (l.variation !== null && new D(l.variation).abs().gt(AUTO_APPLY_MAX_VARIATION_PCT)) return "ecart";
  return "appliquer";
}

export const PENDING_REASON_LABEL: Record<Exclude<AutoDecision, "appliquer">, string> = {
  non_reconnu: "Produit non reconnu",
  prix_illisible: "Sans prix lisible",
  ecart: `Écart de plus de ${AUTO_APPLY_MAX_VARIATION_PCT} %`,
  sans_colis: "Colis inconnu",
  unite: "Unité à vérifier",
  nouveau: "Nouveau produit",
  non_verifie: "Expéditeur non vérifié",
};

/** Résultats écrits par Gmail, un par contrôle ; vide si l'en-tête n'est pas de lui ou paraît fabriqué. */
function resultatsGmail(entete: string | null | undefined): string[] {
  const h = (entete ?? "")
    .slice(0, 5000)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/ header\.b="[a-z0-9+/=]{0,200}"/g, "");
  if (/["\\]/.test(h)) return [];
  const [serveur, ...parts] = h.replace(/\([^()]*\)/g, " ").split(";");
  // Une parenthèse qui reste : commentaire mal fermé, donc fabriqué.
  return /^mx\.google\.com\s*$/.test(serveur!) && !parts.some((p) => /[()]/.test(p)) ? parts : [];
}

/**
 * Expéditeur prouvé (audit sécurité du 21/12/2026) : l'adresse « De » d'un e-mail se tape librement. Gmail écrit en tête de
 * chaque e-mail reçu un en-tête « Authentication-Results: mx.google.com; … » ; seul le PREMIER de ces en-têtes (le plus haut,
 * ajouté par Gmail à la réception) compte, un expéditeur peut en glisser d'autres plus bas. L'expéditeur est prouvé si DMARC
 * passe pour le domaine de « De », ou si DKIM ou SPF passent pour ce même domaine (ou un de ses sous-domaines).
 * Gmail recopie dans cet en-tête l'adresse d'envoi, que l'expéditeur choisit : commentaires retirés, et rien n'est prouvé dès
 * qu'un texte entre guillemets autre que le début de la signature (`header.b="…"`) s'y trouve (C13-145).
 */
export function senderAuthenticated(firstAuthResults: string | null | undefined, from: string | null): boolean {
  const addr = bareEmail(from);
  const fromDomain = addr?.split("@")[1] ?? null;
  if (!fromDomain) return false;
  const aligned = (d: string | undefined) => {
    const x = (d ?? "").replace(/^@/, "").split("@").pop() ?? "";
    if (!x.includes(".")) return false;
    return x === fromDomain || fromDomain.endsWith(`.${x}`) || x.endsWith(`.${fromDomain}`);
  };
  for (const part of resultatsGmail(firstAuthResults)) {
    const p = part.trim();
    const res = /^(dmarc|dkim|spf)=(\w+)/.exec(p);
    if (!res || res[2] !== "pass") continue;
    if (res[1] === "dmarc" && aligned(/ header\.from=([^\s;]+)/.exec(p)?.[1])) return true;
    if (res[1] === "dkim" && aligned(/ header\.(?:d|i)=([^\s;]+)/.exec(p)?.[1])) return true;
    if (res[1] === "spf" && aligned(/ smtp\.mailfrom=([^\s;]+)/.exec(p)?.[1])) return true;
  }
  return false;
}

type ReviewState = { status: string; reviewedAt: Date | null };
/** Mercuriale qui attend encore une décision : « Laisser ces lignes de côté » la termine (CMD-360). */
export const awaitsReview = (r: ReviewState) => r.status === "a_verifier" && !r.reviewedAt;
