/**
 * Kit presse (module Marketing, v0.383) : une page publique à envoyer à un journaliste, un blogueur ou un influenceur.
 * Droits : `marketing.view` (voir), `marketing.manage` (partager, présentation, photos).
 * Tout est repris des autres modules (nom, adresse, téléphone, site, Instagram, logo, carte en ligne, photos) :
 * rien à ressaisir. Rien n'est envoyé : le restaurant copie le lien lui-même.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { siteUrl } from "@/lib/site/url";
import { frPhone } from "@/lib/reputation/review-card";
import { writeAudit } from "./audit";
import { uploadMedia } from "./media";
import { requireEstablishment } from "./scope";

export class PressKitError extends Error {}
export const MAX_KIT_PHOTOS = 12;
const tokenRe = /^[A-Za-z0-9_-]{16,40}$/;
/** Lien Google Maps vers une adresse (bouton « Itinéraire »). */
export const mapsUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
const K = schema.pressKits;
const M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const newToken = () => randomBytes(15).toString("base64url");

/* ──────────────── Infos du restaurant reprises des autres modules ──────────────── */

export type EstInfo = {
  name: string; address: string; phone: string; website: string; instagram: string | null; description: string;
  menuUrl: string | null; allergenUrl: string | null; hasLogo: boolean;
};

async function establishmentInfo(orgId: string, establishmentId: string, dbx: DB): Promise<EstInfo | null> {
  const E = schema.establishments;
  const [e] = await dbx.select({ name: E.name, line: E.addressLine, pc: E.postalCode, city: E.city, phone: E.contactPhone }).from(E)
    .where(and(eq(E.id, establishmentId), eq(E.organizationId, orgId)));
  if (!e) return null;
  const P = schema.seoProfiles;
  const [seo] = await dbx.select({ phone: P.phone, website: P.website, links: P.links, description: P.description }).from(P).where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, orgId)));
  const B = schema.studioBrands;
  const [b] = await dbx.select({ name: B.displayName, logo: B.logoMime }).from(B).where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, orgId)));
  const RS = schema.reputationSettings;
  const [rs] = await dbx.select({ logo: RS.cardLogoMime }).from(RS).where(and(eq(RS.establishmentId, establishmentId), eq(RS.organizationId, orgId)));
  const C = schema.menuCards;
  const [card] = await dbx.select({ token: C.publicToken }).from(C)
    .where(and(eq(C.establishmentId, establishmentId), eq(C.organizationId, orgId), isNotNull(C.publicToken), isNull(C.archivedAt))).orderBy(desc(C.updatedAt)).limit(1);
  const AP = schema.allergenPages;
  const [ap] = await dbx.select({ token: AP.token }).from(AP).where(and(eq(AP.establishmentId, establishmentId), eq(AP.organizationId, orgId), eq(AP.enabled, true)));
  const insta = seo?.links?.instagram?.match(/instagram\.com\/([A-Za-z0-9._]+)/)?.[1] ?? null;
  return {
    name: b?.name || e.name, address: [e.line, [e.pc, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    phone: frPhone(seo?.phone || e.phone || ""), website: seo?.website || "", instagram: insta, description: seo?.description?.trim() || "",
    menuUrl: card?.token ? `/carte/${card.token}` : null, allergenUrl: ap?.token ? `/allergenes/${ap.token}` : null,
    hasLogo: !!(rs?.logo || b?.logo),
  };
}

async function logoBytes(orgId: string, establishmentId: string, dbx: DB): Promise<{ data: Buffer; mime: string } | null> {
  const RS = schema.reputationSettings;
  const [s] = await dbx.select({ data: RS.cardLogo, mime: RS.cardLogoMime }).from(RS).where(and(eq(RS.establishmentId, establishmentId), eq(RS.organizationId, orgId)));
  if (s?.data && s.mime) return { data: s.data, mime: s.mime };
  const B = schema.studioBrands;
  const [b] = await dbx.select({ data: B.logo, mime: B.logoMime }).from(B).where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, orgId)));
  return b?.data && b.mime ? { data: b.data, mime: b.mime } : null;
}

/** Photos du kit : celles choisies, sinon les plus récentes de l'établissement (plats des fiches techniques, envois). */
async function kitPhotoIds(orgId: string, establishmentId: string, chosen: string[], dbx: DB): Promise<string[]> {
  if (chosen.length) {
    const ok = await dbx.select({ id: M.id }).from(M).where(and(eq(M.organizationId, orgId), inArray(M.id, chosen), isNull(M.archivedAt)));
    const set = new Set(ok.map((r) => r.id));
    return chosen.filter((id) => set.has(id)).slice(0, MAX_KIT_PHOTOS);
  }
  const rows = await dbx.select({ id: M.id }).from(M)
    .where(and(eq(M.organizationId, orgId), eq(M.establishmentId, establishmentId), isNull(M.archivedAt), ne(M.source, "produit")))
    .orderBy(desc(M.createdAt)).limit(MAX_KIT_PHOTOS);
  return rows.map((r) => r.id);
}

/* ──────────────── Kit presse ──────────────── */

export type Kit = { shared: boolean; token: string | null; pitch: string; chosen: boolean; photoIds: string[]; info: EstInfo };

export async function getKit(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<Kit> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [k] = await dbx.select({ token: K.publicToken, pitch: K.pitch, photoIds: K.photoIds }).from(K).where(and(eq(K.establishmentId, establishmentId), eq(K.organizationId, ctx.organizationId)));
  const info = (await establishmentInfo(ctx.organizationId, establishmentId, dbx))!;
  const chosen = k?.photoIds ?? [];
  return {
    shared: !!k?.token, token: k?.token ?? null, pitch: k?.pitch || info.description, chosen: chosen.length > 0,
    photoIds: await kitPhotoIds(ctx.organizationId, establishmentId, chosen, dbx), info,
  };
}

async function upsertKit(ctx: AccessContext, establishmentId: string, set: Partial<typeof K.$inferInsert>, action: string, after: Record<string, unknown>, dbx: DB) {
  await dbx.transaction(async (tx) => {
    await tx.insert(K).values({ establishmentId, organizationId: ctx.organizationId, ...set, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: K.establishmentId, set: { ...set, updatedBy: ctx.userId, updatedAt: new Date() } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action, entityType: "establishment", entityId: establishmentId, after });
  });
}

/** Partager le kit (lien public) ou le retirer. Repartager = nouveau lien. */
export async function setKitShared(ctx: AccessContext, establishmentId: string, on: boolean, dbx: DB = defaultDb): Promise<string | null> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [k] = await dbx.select({ token: K.publicToken }).from(K).where(and(eq(K.establishmentId, establishmentId), eq(K.organizationId, ctx.organizationId)));
  if (on && k?.token) return k.token;
  if (!on && !k?.token) return null;
  const token = on ? newToken() : null;
  await upsertKit(ctx, establishmentId, { publicToken: token }, on ? "press_kit.share" : "press_kit.unshare", { shared: on }, dbx);
  return token;
}

export async function saveKitPitch(ctx: AccessContext, establishmentId: string, pitch: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = pitch.trim();
  if (t.length > 400) throw new PressKitError("400 caractères au plus.");
  await upsertKit(ctx, establishmentId, { pitch: t }, "press_kit.pitch", { pitch: t.slice(0, 120) }, dbx);
}

/** Ajoute des photos (médiathèque, étiquette « kit presse ») : la sélection automatique devient la liste choisie. */
export async function addKitPhotos(ctx: AccessContext, establishmentId: string, files: Uint8Array[], dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "marketing.manage");
  const kit = await getKit(ctx, establishmentId, dbx);
  const ids = [...kit.photoIds];
  for (const bytes of files) {
    if (ids.length >= MAX_KIT_PHOTOS) break;
    try {
      const r = await uploadMedia(ctx, { bytes, title: "Kit presse", tags: "kit presse", establishmentId }, dbx);
      if (!ids.includes(r.id)) ids.push(r.id);
    } catch (e) { throw new PressKitError(e instanceof Error ? e.message : "Photo refusée."); }
  }
  await upsertKit(ctx, establishmentId, { photoIds: ids }, "press_kit.photos", { count: ids.length }, dbx);
  return ids.length;
}

export async function removeKitPhoto(ctx: AccessContext, establishmentId: string, photoId: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const kit = await getKit(ctx, establishmentId, dbx);
  // Plus aucune photo choisie : les photos les plus récentes de l'établissement reviennent toutes seules.
  const ids = kit.photoIds.filter((id) => id !== photoId);
  await upsertKit(ctx, establishmentId, { photoIds: ids }, "press_kit.photo_remove", { photoId }, dbx);
}

export type PublicKit = { info: EstInfo; pitch: string; photoIds: string[]; updatedAt: Date };

async function kitByToken(token: string, dbx: DB) {
  if (!tokenRe.test(token)) return null;
  const [k] = await dbx.select({ est: K.establishmentId, org: K.organizationId, pitch: K.pitch, photoIds: K.photoIds, updatedAt: K.updatedAt }).from(K).where(eq(K.publicToken, token));
  return k ?? null;
}

/** Kit presse public (sans session) : seuls les kits partagés répondent. */
export async function publicKit(token: string, dbx: DB = defaultDb): Promise<PublicKit | null> {
  const k = await kitByToken(token, dbx);
  if (!k) return null;
  const info = await establishmentInfo(k.org, k.est, dbx);
  if (!info) return null;
  return { info, pitch: k.pitch || info.description, photoIds: await kitPhotoIds(k.org, k.est, k.photoIds, dbx), updatedAt: k.updatedAt };
}

/** Photo d'un kit partagé : seulement si elle fait partie du kit. */
export async function publicKitPhoto(token: string, photoId: string, dbx: DB = defaultDb): Promise<{ data: Buffer; mime: string } | null> {
  if (!isUuid(photoId)) return null;
  const k = await kitByToken(token, dbx);
  if (!k) return null;
  const ids = await kitPhotoIds(k.org, k.est, k.photoIds, dbx);
  if (!ids.includes(photoId)) return null;
  const [m] = await dbx.select({ data: M.data, mime: M.mime }).from(M).where(and(eq(M.id, photoId), eq(M.organizationId, k.org)));
  return m ?? null;
}

export async function publicKitLogo(token: string, dbx: DB = defaultDb) {
  const k = await kitByToken(token, dbx);
  return k ? logoBytes(k.org, k.est, dbx) : null;
}

/** Photo de la médiathèque pour l'aperçu du kit (personne connectée). */
export async function kitPhotoForPreview(ctx: AccessContext, establishmentId: string, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const kit = await getKit(ctx, establishmentId, dbx);
  if (!kit.photoIds.includes(photoId)) return null;
  const [m] = await dbx.select({ data: M.data, mime: M.mime }).from(M).where(and(eq(M.id, photoId), eq(M.organizationId, ctx.organizationId)));
  return m ?? null;
}

export const kitPublicUrl = (token: string) => `${siteUrl()}/kit/${token}`;

/** Logo pour l'aperçu (personne connectée). */
export async function kitLogoForPreview(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return logoBytes(ctx.organizationId, establishmentId, dbx);
}

