/**
 * Téléchargement du bon de commande (v0.441).
 *
 * Nom du fichier (demande du porteur du 14/12/2026) : numéro du bon + fournisseur + date de commande,
 * « BC-2026-0012-Metro-2026-12-14.pdf ». Le numéro porte déjà le préfixe « BC- » (sendOrder) : il n'est pas doublé.
 *
 * Applications des stores (Capacitor) : leur vue web ne sait ni afficher un PDF (Android) ni enregistrer un fichier, et un
 * lien « nouvel onglet » part dans Safari sans la session (iPhone). Le bouton y ouvre donc le navigateur du téléphone sur
 * un lien qui porte un jeton signé (HMAC-SHA256, clé dérivée de ALTAIR_ENCRYPTION_KEY), valable 10 minutes, qui fixe
 * l'organisation, la commande et le périmètre d'établissements de la personne : le navigateur n'a pas besoin de session.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ORDER_PDF_LINK_TTL_MS = 10 * 60_000;

/** « Crèmerie / Martin » → « Crèmerie-Martin » : caractères interdits dans un nom de fichier retirés, espaces en tirets. */
function filePart(s: string, max: number): string {
  return s
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, max);
}
const ascii = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[Œœ]/g, (c) => (c === "Œ" ? "OE" : "oe"))
    .replace(/[Ææ]/g, (c) => (c === "Æ" ? "AE" : "ae"))
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");

/** Nom du fichier : « <numéro>-<Fournisseur>-<AAAA-MM-JJ>.pdf » (brouillon : « BC-brouillon-… »). */
export function orderPdfFileName(o: { number: string | null; supplier: string; orderedOn: string }): string {
  const num = o.number ? filePart(o.number, 40) : "BC-brouillon";
  const sup = filePart(o.supplier, 60);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(o.orderedOn) ? o.orderedOn : "";
  return `${[num, sup, date].filter(Boolean).join("-")}.pdf`;
}

/** En-tête Content-Disposition : nom ASCII de secours + nom exact en UTF-8 (RFC 6266 / 5987), accents gardés. */
export function contentDisposition(kind: "attachment" | "inline", fileName: string): string {
  const fallback = ascii(fileName.replace(/\.pdf$/i, "")) || "bon-de-commande";
  return `${kind}; filename="${fallback}.pdf"; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

const FALLBACK = Symbol.for("altair.order-pdf-link.secret");
type G = typeof globalThis & { [FALLBACK]?: Buffer };
function secret(env: Record<string, string | undefined> = process.env): Buffer {
  const hex = env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex))
    return createHmac("sha256", Buffer.from(hex, "hex")).update("altair:order-pdf-link:v1").digest();
  const g = globalThis as G;
  return (g[FALLBACK] ??= randomBytes(32));
}
const sign = (body: string, env?: Record<string, string | undefined>) =>
  createHmac("sha256", secret(env)).update(body).digest("base64url");

/** Ce que fixe le jeton : la commande, l'organisation, la personne et ses établissements (null = tous). */
export interface OrderPdfLinkPayload {
  org: string;
  user: string;
  order: string;
  est: string[] | null;
  exp: number;
}

export function createOrderPdfToken(
  p: Omit<OrderPdfLinkPayload, "exp">,
  now: Date = new Date(),
  env?: Record<string, string | undefined>,
): string {
  const payload: OrderPdfLinkPayload = {
    org: p.org,
    user: p.user,
    order: p.order,
    est: p.est ? p.est.slice(0, 200) : null,
    exp: now.getTime() + ORDER_PDF_LINK_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, env)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Jeton vérifié et non expiré, sinon null. */
export function readOrderPdfToken(
  token: string,
  now: Date = new Date(),
  env?: Record<string, string | undefined>,
): OrderPdfLinkPayload | null {
  const m = /^([A-Za-z0-9_-]{10,12000})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sign(m[1]!, env)),
    got = Buffer.from(m[2]!);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1]!, "base64url").toString("utf8")) as OrderPdfLinkPayload;
    if (typeof p.exp !== "number" || p.exp < now.getTime()) return null;
    if (
      ![p.org, p.order].every((x) => typeof x === "string" && UUID.test(x)) ||
      typeof p.user !== "string" ||
      !/^[\w-]{1,64}$/.test(p.user)
    )
      return null;
    if (p.est !== null && !(Array.isArray(p.est) && p.est.every((x) => typeof x === "string" && UUID.test(x))))
      return null;
    return p;
  } catch {
    return null;
  }
}

/**
 * Adresse qui sort de l'application des stores : la vue web garde les adresses d'ALTAIR (altair.paris et l'ancienne) et
 * confie toute autre adresse au navigateur du téléphone. www.altair.paris renvoie (301) vers altair.paris avec le même
 * chemin (deploy/add-domain.sh) : le lien part donc dans le navigateur et y aboutit au bon PDF.
 */
export function browserOrigin(origin: string): string {
  try {
    const u = new URL(origin);
    if (u.hostname === "localhost" || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith("www.")) return u.origin;
    return `${u.protocol}//www.${u.host}`;
  } catch {
    return origin;
  }
}
