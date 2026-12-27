/**
 * Carte d'avis à imprimer (v0.292) : réglages par établissement, logo, PDF.
 * Droits : `reviews.view` (voir, télécharger), `reviews.manage` (modifier, logo).
 * Rien n'est envoyé : le PDF est seulement téléchargé ; le chat est compris par des règles (`applyCardMessage`).
 */
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  BALANCED_PHRASE,
  DEFAULT_PHRASE,
  carteAEnregistrer,
  cardFileName,
  cardSheet,
  cardSize,
  reporterChangements,
  type CardDefaults,
  type ReviewCard,
} from "@/lib/reputation/review-card";
import { parseCard, reviewCardSchema } from "@/lib/reputation/review-card-schema";
import { reviewCardPdf, type CardLogo } from "@/lib/reputation/review-card-pdf";
import { isBleed } from "@/lib/typo/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { establishmentConnection, googleReviewUri } from "@/lib/services/marketing/google-connection";
import { contactShown, googleListingInfo } from "@/lib/services/marketing/seo";
import { reviewQrUrl } from "@/lib/services/marketing/review-platforms";
import { DomainError } from "@/lib/errors";
import { logged } from "@/lib/fallback";
import { photoCoupee } from "@/lib/images/photo-coupee";
import { MAX_PDF_PNG_PIXELS, loadImageSafe, readImageHeader, safeToDecode } from "@/lib/images/safe-image";

export class ReviewCardError extends DomainError {}
const S = schema.reputationSettings;
const B = schema.studioBrands;
export const MAX_CARD_LOGO_BYTES = 2 * 1024 * 1024;

async function defaultsFor(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
): Promise<CardDefaults & { studioLogo: string | null }> {
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [b] = await dbx
    .select({
      name: B.displayName,
      background: B.background,
      primary: B.primary,
      text: B.text,
      logo: sql<string | null>`md5(${B.logo})`,
    })
    .from(B)
    .where(and(eq(B.establishmentId, e.id), eq(B.organizationId, ctx.organizationId)));
  const adresse = [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const P = schema.seoProfiles;
  const [seo] = await dbx
    .select({ phone: P.phone, website: P.website, description: P.description, links: P.links })
    .from(P)
    .where(and(eq(P.establishmentId, e.id), eq(P.organizationId, ctx.organizationId)));
  // Téléphone et site : ceux d'ALTAIR, sinon ceux de la fiche Google reliée.
  const contact = contactShown(seo, await googleListingInfo(ctx.organizationId, e.id, dbx));
  const insta = seo?.links?.instagram?.match(/instagram\.com\/([A-Za-z0-9._]+)/)?.[1];
  return {
    name: b?.name ?? e.name,
    adresse,
    telephone: contact.phone ?? "",
    site: contact.website ?? "",
    reseau: insta ? `@${insta}` : "",
    brand: b ? { fond: b.background, texte: b.text, accent: b.primary } : null,
    studioLogo: b?.logo ?? null,
  };
}

/** Carte de l'établissement (valeurs de départ tant qu'elle n'a pas été modifiée), lien d'avis et présence d'un logo. */
export async function getReviewCard(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  origin: string | null = null,
) {
  assertPermission(ctx, "reviews.view");
  const d = await defaultsFor(ctx, establishmentId, dbx);
  const [s] = await dbx
    .select({ card: S.reviewCard, reviewUrl: S.reviewUrl, logo: sql<string | null>`md5(${S.cardLogo})` })
    .from(S)
    .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
  const { studioLogo, ...defaults } = d;
  const balanced = origin ? await reviewQrUrl(ctx, establishmentId, origin, dbx) : null;
  const card = parseCard(s?.card ?? null, defaults);
  if (balanced?.startsWith(`${origin}/avis/`) && card.phrase === DEFAULT_PHRASE) card.phrase = BALANCED_PHRASE;
  return {
    card,
    defaults,
    saved: !!s?.card,
    // QR « équilibré » (v0.396) : lien ALTAIR /avis/<jeton> dès que deux plateformes ont leur lien d'avis ; sinon Google.
    reviewUrl:
      balanced ??
      googleReviewUri(await establishmentConnection(ctx.organizationId, establishmentId, dbx)) ??
      s?.reviewUrl ??
      null,
    logo: s?.logo ? ("carte" as const) : studioLogo ? ("studio" as const) : null,
    /** Change avec l'image : un logo remplacé s'affiche aussitôt, au lieu de l'ancien gardé par le téléphone. */
    logoVersion: s?.logo ?? studioLogo,
  };
}

export async function saveReviewCard(
  ctx: AccessContext,
  establishmentId: string,
  input: unknown,
  dbx: DB = defaultDb,
  /** Carte affichée avant le changement : ce qu'un collègue a modifié entre-temps est gardé. */
  avant: unknown = null,
): Promise<ReviewCard> {
  assertPermission(ctx, "reviews.manage");
  const defaults = await defaultsFor(ctx, establishmentId, dbx);
  const p = reviewCardSchema.safeParse(input);
  if (!p.success) throw new ReviewCardError(p.error.issues[0]?.message ?? "Réglages de la carte invalides.");
  if (p.data.format === "libre" && !p.data.custom)
    throw new ReviewCardError("Indiquez la taille libre (ex. « 90 x 60 mm »).");
  const vue = reviewCardSchema.safeParse(avant);
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `carte-avis:${establishmentId}`);
    const [cur] = await tx
      .select({ card: S.reviewCard })
      .from(S)
      .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
    const card = vue.success ? reporterChangements(parseCard(cur?.card ?? null, defaults), vue.data, p.data) : p.data;
    const reviewCard = carteAEnregistrer(card, defaults);
    await tx
      .insert(S)
      .values({ establishmentId, organizationId: ctx.organizationId, reviewCard, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { reviewCard, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.card_save",
      entityType: "establishment",
      entityId: establishmentId,
      after: { format: card.format, titre: card.titre },
    });
    return card;
  });
}

/** Logo propre à la carte : nouvelle image, ou « remove » pour revenir au logo de la charte Studio (s'il existe). */
export async function saveCardLogo(
  ctx: AccessContext,
  establishmentId: string,
  logo: Uint8Array | "remove",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  let set: { cardLogo: Buffer | null; cardLogoMime: string | null } = { cardLogo: null, cardLogoMime: null };
  if (logo !== "remove") {
    if (!logo.length) throw new ReviewCardError("Choisissez une image de logo.");
    if (logo.length > MAX_CARD_LOGO_BYTES) throw new ReviewCardError("Logo trop lourd : 2 Mo au maximum.");
    const mime = sniffMime(logo);
    if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp")
      throw new ReviewCardError("Le logo doit être une image PNG, JPEG ou WebP.");
    // Trop de pixels : le PDF se ferait sans le logo, sans prévenir. Refusé ici, avec la raison.
    const h = readImageHeader(logo);
    if (!h || !safeToDecode(logo)) throw new ReviewCardError("Image de logo illisible ou trop grande.");
    if (photoCoupee(logo)) throw new ReviewCardError("Logo arrivé incomplet. Choisissez-le à nouveau.");
    if (mime !== "image/jpeg" && h.width * h.height > MAX_PDF_PNG_PIXELS)
      throw new ReviewCardError("Logo trop grand pour l'impression : 3 000 × 3 000 pixels suffisent.");
    set = { cardLogo: Buffer.from(logo), cardLogoMime: mime };
  }
  await dbx.transaction(async (tx) => {
    await tx
      .insert(S)
      .values({ establishmentId, organizationId: ctx.organizationId, ...set, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: S.establishmentId, set: { ...set, updatedBy: ctx.userId, updatedAt: new Date() } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.card_logo",
      entityType: "establishment",
      entityId: establishmentId,
      after: { logo: logo === "remove" ? "retiré" : "remplacé" },
    });
  });
}

/** Logo de la carte : le sien, sinon celui de la charte Studio. */
export async function readCardLogo(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<{ data: Buffer; mime: string } | null> {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [s] = await dbx
    .select({ data: S.cardLogo, mime: S.cardLogoMime })
    .from(S)
    .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
  if (s?.data && s.mime) return { data: s.data, mime: s.mime };
  const [b] = await dbx
    .select({ data: B.logo, mime: B.logoMime })
    .from(B)
    .where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, ctx.organizationId)));
  return b?.data && b.mime ? { data: b.data, mime: b.mime } : null;
}

async function pdfLogo(m: { data: Buffer; mime: string } | null): Promise<CardLogo> {
  if (!m) return null;
  const bytes = new Uint8Array(m.data);
  if (m.mime === "image/jpeg") return { bytes, kind: "jpg" };
  if (m.mime === "image/png") return { bytes, kind: "png" };
  // WebP : converti en PNG pour garder la transparence.
  const { createCanvas } = await import("@napi-rs/canvas");
  // Logo abîmé enregistré avant le contrôle : la carte se fait sans lui, jamais une page d'erreur.
  const img = await loadImageSafe(bytes).catch(logged("carte d'avis, logo illisible", null));
  if (!img) return null;
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  return { bytes: new Uint8Array(await c.encode("png")), kind: "png" };
}

export type CardExport = { bleed: number; marks: boolean; sheet: boolean };

/** PDF de la carte enregistrée (téléchargement seulement). */
export async function exportReviewCardPdf(
  ctx: AccessContext,
  establishmentId: string,
  o: CardExport,
  dbx: DB = defaultDb,
  origin: string | null = null,
) {
  if (!isBleed(o.bleed)) throw new ReviewCardError("Fond perdu invalide (0, 3 ou 5 mm).");
  const r = await getReviewCard(ctx, establishmentId, dbx, origin);
  const logo = r.card.logo ? await pdfLogo(await readCardLogo(ctx, establishmentId, dbx)) : null;
  const sheet = o.sheet && !!cardSheet(cardSize(r.card));
  const bytes = await reviewCardPdf(r.card, logo, {
    ...o,
    sheet,
    qrUrl: r.reviewUrl,
    title: `Carte d'avis · ${r.card.titre || r.defaults.name}`,
  });
  return { bytes, fileName: cardFileName(r.card.titre || r.defaults.name, r.card, sheet) };
}
