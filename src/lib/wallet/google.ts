/**
 * Carte Google Wallet (v0.571) : lien « Ajouter à Google Wallet » = JWT signé (RS256) par le compte de service de
 * l'émetteur, qui contient la classe (le programme de l'établissement) et l'objet (la carte du client). Mise à jour des
 * tampons : API REST walletobjects (PATCH de l'objet). Documentation : developers.google.com/wallet/retail/loyalty-cards
 * (vérifiée le 18/12/2026).
 */
import { appelExterne } from "@/lib/http/appel-externe";
import { createSign } from "node:crypto";
import type { GoogleWalletConfig } from "./config";
import { cutText } from "@/lib/format/couper";
import { stampsLabel, type WalletCard } from "./card";

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");

export function signJwt(payload: object, cfg: Pick<GoogleWalletConfig, "privateKey">): string {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(cfg.privateKey);
  return `${head}.${body}.${b64url(sig)}`;
}

/** Identifiants Google : « émetteur.suffixe », suffixe en lettres, chiffres, « . », « _ » ou « - ». */
export const classId = (cfg: Pick<GoogleWalletConfig, "issuerId">, establishmentId: string) =>
  `${cfg.issuerId}.altair_${establishmentId.replace(/-/g, "")}`;
export const objectId = (cfg: Pick<GoogleWalletConfig, "issuerId">, cardId: string) =>
  `${cfg.issuerId}.carte_${cardId.replace(/-/g, "")}`;

/** Longueurs conseillées par Google : le nom est coupé entre deux mots (« Restaurant Le Soleil … »), jamais au milieu. */
export function loyaltyClass(card: WalletCard, cfg: Pick<GoogleWalletConfig, "issuerId">, logoUrl: string) {
  return {
    id: classId(cfg, card.establishmentId),
    issuerName: cutText(card.establishment, 20),
    programName: cutText(`Fidélité ${card.establishment}`, 40),
    programLogo: { sourceUri: { uri: logoUrl } },
    hexBackgroundColor: "#0c3974",
    reviewStatus: "UNDER_REVIEW",
    countryCode: "FR",
  };
}

export function loyaltyObject(card: WalletCard, cfg: Pick<GoogleWalletConfig, "issuerId">) {
  return {
    id: objectId(cfg, card.id),
    classId: classId(cfg, card.establishmentId),
    state: "ACTIVE",
    accountId: card.code,
    accountName: card.firstName ?? card.code,
    loyaltyPoints: { label: "Tampons", balance: { string: stampsLabel(card) } },
    secondaryLoyaltyPoints: { label: "Récompenses", balance: { int: card.available } },
    textModulesData: [{ id: "recompense", header: "Récompense", body: card.rewardLabel }],
    barcode: { type: "QR_CODE", value: card.url, alternateText: card.code },
  };
}

/** Lien « Ajouter à Google Wallet ». */
export function saveUrl(card: WalletCard, cfg: GoogleWalletConfig, origin: string, logoUrl: string): string {
  const jwt = signJwt(
    {
      iss: cfg.clientEmail,
      aud: "google",
      typ: "savetowallet",
      origins: [origin],
      payload: { loyaltyClasses: [loyaltyClass(card, cfg, logoUrl)], loyaltyObjects: [loyaltyObject(card, cfg)] },
    },
    cfg,
  );
  return `https://pay.google.com/gp/v/save/${jwt}`;
}

/** 8 s au plus : la carte se met à jour pendant qu'une personne attend son tampon. */
const walletFetch: typeof fetch = (url, init) => appelExterne(url, { ...init, signal: AbortSignal.timeout(8_000) });

/** Jeton d'accès OAuth du compte de service (portée wallet_object.issuer). */
async function accessToken(cfg: GoogleWalletConfig, fetchFn: typeof fetch): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt(
    {
      iss: cfg.clientEmail,
      scope: "https://www.googleapis.com/auth/wallet_object.issuer",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    },
    cfg,
  );
  const r = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!r.ok) throw new Error(`Google Wallet : jeton refusé (${r.status}).`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/** Jeton gardé 50 minutes (Google le donne pour une heure) : changer le programme met à jour des centaines de cartes d'affilée. */
const TOKEN_MS = 50 * 60_000;
const tokens = new WeakMap<typeof fetch, Map<string, { token: Promise<string>; until: number }>>();
function cachedToken(cfg: GoogleWalletConfig, fetchFn: typeof fetch): Promise<string> {
  let mine = tokens.get(fetchFn);
  if (!mine) tokens.set(fetchFn, (mine = new Map()));
  const known = mine.get(cfg.clientEmail);
  if (known && known.until > Date.now()) return known.token;
  const token = accessToken(cfg, fetchFn);
  const entry = { token, until: Date.now() + TOKEN_MS };
  mine.set(cfg.clientEmail, entry);
  // Un refus n'est pas gardé : la carte suivante redemande un jeton.
  token.catch(() => {
    if (mine.get(cfg.clientEmail) === entry) mine.delete(cfg.clientEmail);
  });
  return token;
}

/** Met à jour une carte déjà ajoutée à Google Wallet : tampons, récompenses, libellé de la récompense et prénom. */
export async function updateObject(card: WalletCard, cfg: GoogleWalletConfig, fetchFn: typeof fetch = walletFetch) {
  const token = await cachedToken(cfg, fetchFn);
  const o = loyaltyObject(card, cfg);
  const r = await fetchFn(
    `https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(o.id)}`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        accountName: o.accountName,
        loyaltyPoints: o.loyaltyPoints,
        secondaryLoyaltyPoints: o.secondaryLoyaltyPoints,
        textModulesData: o.textModulesData,
      }),
    },
  );
  if (r.status === 401) tokens.get(fetchFn)?.delete(cfg.clientEmail);
  if (!r.ok && r.status !== 404) throw new Error(`Google Wallet : mise à jour refusée (${r.status}).`);
}

/**
 * Carte supprimée dans ALTAIR (client effacé, fiches fusionnées, compte fermé). Google ne permet pas de supprimer un objet
 * (FAQ Google Wallet, relue le 25/12/2026) : il est désactivé et vidé du prénom, du numéro de carte et du QR. Le client
 * peut ensuite le retirer lui-même de son téléphone. 404 : jamais enregistré chez Google, rien à faire.
 */
export async function closeObject(cardId: string, cfg: GoogleWalletConfig, fetchFn: typeof fetch = walletFetch) {
  const token = await cachedToken(cfg, fetchFn);
  const r = await fetchFn(
    `https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${encodeURIComponent(objectId(cfg, cardId))}`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        state: "INACTIVE",
        accountId: CLOSED_LABEL,
        accountName: CLOSED_LABEL,
        loyaltyPoints: { label: "Tampons", balance: { string: "0" } },
        secondaryLoyaltyPoints: { label: "Récompenses", balance: { int: 0 } },
        textModulesData: [{ id: "recompense", header: "Carte supprimée", body: "Cette carte n'est plus valable." }],
        barcode: { type: "QR_CODE", value: CLOSED_LABEL, alternateText: CLOSED_LABEL },
      }),
    },
  );
  if (r.status === 401) tokens.get(fetchFn)?.delete(cfg.clientEmail);
  if (!r.ok && r.status !== 404) throw new Error(`Google Wallet : désactivation refusée (${r.status}).`);
}
const CLOSED_LABEL = "Carte supprimée";
