/**
 * Influenceurs (module Marketing, v0.383) : collaborations, QR code par influenceur et kit presse partageable.
 * Droits : `marketing.view` (voir), `marketing.manage` (ajouter, modifier, partager le kit).
 * Tout est repris des autres modules (nom, adresse, téléphone, site, Instagram, logo, carte en ligne, photos) :
 * rien à ressaisir. Rien n'est envoyé : le restaurant copie le lien ou montre le QR code lui-même.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  InfluenceError, MAX_KIT_PHOTOS, autoStatus, baseCode, displayName, freeCode, influencerInput, isPlatform, isStatus,
  outcome, parisDay, parseEuros, parseProfile, tokenRe, type Outcome, type Platform, type Status,
} from "@/lib/influence/rules";
import { siteUrl } from "@/lib/site/url";
import { frPhone } from "@/lib/reputation/review-card";
import { writeAudit } from "./audit";
import { uploadMedia } from "./media";
import { requireEstablishment } from "./scope";

export { InfluenceError };
const I = schema.influencers;
const K = schema.influencerKits;
const SD = schema.influencerScanDays;
const M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const newToken = () => randomBytes(15).toString("base64url");

export type InfluencerRow = {
  id: string; establishmentId: string; name: string; handle: string | null; platform: Platform; profileUrl: string | null;
  status: Status; visitOn: string | null; offer: string; offerValue: string | null; contentUrl: string | null; contentOn: string | null;
  code: string; qrToken: string; createdAt: Date; result: Outcome;
};

const cols = {
  id: I.id, establishmentId: I.establishmentId, name: I.name, handle: I.handle, platform: I.platform, profileUrl: I.profileUrl, status: I.status,
  visitOn: I.visitOn, offer: I.offer, offerValue: I.offerValue, contentUrl: I.contentUrl, contentOn: I.contentOn, code: I.code, qrToken: I.qrToken,
  walkIns: I.walkIns, createdAt: I.createdAt,
};
type Raw = { [K in keyof typeof cols]: unknown };

function hydrate(r: Raw, scans: { scans: number; people: number } | undefined, today: string): InfluencerRow {
  const status = isStatus(r.status) ? r.status : "a_contacter";
  const visitOn = (r.visitOn as string | null) ?? null;
  const contentUrl = (r.contentUrl as string | null) ?? null;
  const offerValue = r.offerValue === null || r.offerValue === undefined ? null : String(r.offerValue);
  return {
    id: String(r.id), establishmentId: String(r.establishmentId), name: String(r.name), handle: (r.handle as string | null) ?? null,
    platform: isPlatform(r.platform) ? r.platform : "autre", profileUrl: (r.profileUrl as string | null) ?? null,
    status: autoStatus({ status, visitOn, contentUrl }, today), visitOn, offer: String(r.offer ?? ""), offerValue, contentUrl,
    contentOn: (r.contentOn as string | null) ?? null, code: String(r.code), qrToken: String(r.qrToken), createdAt: r.createdAt as Date,
    result: outcome(offerValue, scans?.scans ?? 0, scans?.people ?? 0, Number(r.walkIns ?? 0)),
  };
}

async function scanTotals(dbx: DB, orgId: string, ids: string[]) {
  if (!ids.length) return new Map<string, { scans: number; people: number }>();
  const rows = await dbx.select({ id: SD.influencerId, scans: sql<number>`coalesce(sum(${SD.scans}), 0)::int`, people: sql<number>`coalesce(sum(${SD.people}), 0)::int` })
    .from(SD).where(and(eq(SD.organizationId, orgId), inArray(SD.influencerId, ids))).groupBy(SD.influencerId);
  return new Map(rows.map((r) => [r.id, { scans: Number(r.scans), people: Number(r.people) }]));
}

/** Collaborations de l'établissement, les plus récentes d'abord (annulées à la fin). */
export async function listInfluencers(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<InfluencerRow[]> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx.select(cols).from(I)
    .where(and(eq(I.organizationId, ctx.organizationId), eq(I.establishmentId, establishmentId), isNull(I.archivedAt))).orderBy(desc(I.createdAt));
  const totals = await scanTotals(dbx, ctx.organizationId, rows.map((r) => r.id));
  const today = parisDay();
  const list = rows.map((r) => hydrate(r, totals.get(r.id), today));
  return [...list.filter((r) => r.status !== "annule"), ...list.filter((r) => r.status === "annule")];
}

async function loadOne(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new InfluenceError("Influenceur introuvable.");
  const [r] = await dbx.select(cols).from(I).where(and(eq(I.id, id), eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt)));
  if (!r) throw new InfluenceError("Influenceur introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function getInfluencer(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const r = await loadOne(ctx, id, dbx);
  const totals = await scanTotals(dbx, ctx.organizationId, [r.id]);
  const days = await dbx.select({ day: SD.day, scans: SD.scans, people: SD.people }).from(SD)
    .where(and(eq(SD.organizationId, ctx.organizationId), eq(SD.influencerId, r.id))).orderBy(desc(SD.day)).limit(30);
  return { ...hydrate(r, totals.get(r.id), parisDay()), days };
}

type Fields = { name: string; handle: string | null; platform: Platform; profileUrl: string | null; visitOn: string | null; offer: string; offerValue: string | null; contentUrl: string | null };
function readInput(input: unknown, keepPlatform?: Platform): Fields {
  const p = influencerInput.safeParse(input);
  if (!p.success) throw new InfluenceError(p.error.issues[0]?.message ?? "Saisie invalide.");
  const v = p.data;
  const prof = parseProfile(v.profile, keepPlatform ?? "instagram");
  if (!v.name && !prof.handle) throw new InfluenceError("Indiquez un nom ou un compte (@…).");
  return {
    name: displayName(v.name, prof.handle), handle: prof.handle, platform: prof.platform, profileUrl: prof.profileUrl,
    visitOn: v.visitOn, offer: v.offer, offerValue: parseEuros(v.offerValue), contentUrl: v.contentUrl,
  };
}

/** Ajout en une ligne : nom ou @compte (ou lien du profil). Code et QR code créés tout seuls. */
export async function addInfluencer(ctx: AccessContext, establishmentId: string, input: unknown, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const f = readInput(input);
  return dbx.transaction(async (tx) => {
    const taken = new Set((await tx.select({ code: I.code }).from(I).where(eq(I.organizationId, ctx.organizationId))).map((r) => r.code));
    const code = freeCode(baseCode(f.name, f.handle), taken);
    const status = autoStatus({ status: "a_contacter", visitOn: f.visitOn, contentUrl: f.contentUrl }, parisDay());
    const [r] = await tx.insert(I).values({
      organizationId: ctx.organizationId, establishmentId, ...f, status, contentOn: f.contentUrl ? parisDay() : null, code, qrToken: newToken(), createdBy: ctx.userId,
    }).returning({ id: I.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "influencer.create", entityType: "influencer", entityId: r!.id, after: { name: f.name, platform: f.platform, code } });
    return r!.id;
  });
}

/** Modification (visite, offert, valeur, contenu publié). Le statut suit tout seul. */
export async function updateInfluencer(ctx: AccessContext, id: string, input: unknown, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await loadOne(ctx, id, dbx);
  const f = readInput(input, isPlatform(before.platform) ? before.platform : "instagram");
  const prev = isStatus(before.status) ? before.status : "a_contacter";
  const base: Status = prev === "annule" ? "annule" : f.visitOn ? (prev === "a_contacter" ? "prevu" : prev) : prev;
  const status = autoStatus({ status: base === "publie" && !f.contentUrl ? (f.visitOn ? "prevu" : "a_contacter") : base, visitOn: f.visitOn, contentUrl: f.contentUrl }, parisDay());
  const contentOn = f.contentUrl ? (before.contentUrl === f.contentUrl ? before.contentOn : parisDay()) : null;
  await dbx.transaction(async (tx) => {
    await tx.update(I).set({ ...f, status, contentOn, updatedAt: new Date() }).where(and(eq(I.id, before.id), eq(I.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "influencer.update", entityType: "influencer", entityId: before.id,
      before: { status: before.status, offer: before.offer, offerValue: before.offerValue, contentUrl: before.contentUrl }, after: { status, offer: f.offer, offerValue: f.offerValue, contentUrl: f.contentUrl } });
  });
}

/** Statut choisi à la main (bouton) : annuler, reprendre, marquer venu. */
export async function setInfluencerStatus(ctx: AccessContext, id: string, status: Status, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  if (!isStatus(status)) throw new InfluenceError("Statut invalide.");
  const before = await loadOne(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(I).set({ status, updatedAt: new Date() }).where(and(eq(I.id, before.id), eq(I.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "influencer.status", entityType: "influencer", entityId: before.id, before: { status: before.status }, after: { status } });
  });
}

/** « +1 venu » (ou −1 pour corriger) : un client montre le code de l'influenceur en salle. */
export async function addWalkIn(ctx: AccessContext, id: string, delta: 1 | -1, dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "marketing.manage");
  const before = await loadOne(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.update(I).set({ walkIns: sql`greatest(${I.walkIns} + ${delta}, 0)`, updatedAt: new Date() })
      .where(and(eq(I.id, before.id), eq(I.organizationId, ctx.organizationId))).returning({ walkIns: I.walkIns });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: delta > 0 ? "influencer.walk_in" : "influencer.walk_in_undo", entityType: "influencer", entityId: before.id, after: { walkIns: r?.walkIns } });
    return r?.walkIns ?? 0;
  });
}

/** Retire la collaboration de la liste (le QR code cesse de compter et renvoie vers « plus disponible »). */
export async function archiveInfluencer(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await loadOne(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(I).set({ archivedAt: new Date() }).where(and(eq(I.id, before.id), eq(I.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "influencer.archive", entityType: "influencer", entityId: before.id, before: { name: before.name } });
  });
}

/* ──────────────── QR code public ──────────────── */

export const influencerQrUrl = (token: string) => `${siteUrl()}/i/${token}`;

/**
 * Compte un scan (page publique /i/[jeton], sans session). `newPerson` : cet appareil n'avait pas encore scanné aujourd'hui.
 * Rend faux si le QR code n'existe plus.
 */
export async function recordScan(token: string, newPerson: boolean, dbx: DB = defaultDb): Promise<boolean> {
  if (!tokenRe.test(token)) return false;
  const [r] = await dbx.select({ id: I.id, org: I.organizationId }).from(I).where(and(eq(I.qrToken, token), isNull(I.archivedAt)));
  if (!r) return false;
  const people = newPerson ? 1 : 0;
  await dbx.insert(SD).values({ influencerId: r.id, organizationId: r.org, day: parisDay(), scans: 1, people })
    .onConflictDoUpdate({ target: [SD.influencerId, SD.day], set: { scans: sql`${SD.scans} + 1`, people: sql`${SD.people} + ${people}` } });
  return true;
}

/* ──────────────── Infos du restaurant reprises des autres modules ──────────────── */

type EstInfo = {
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
  await upsertKit(ctx, establishmentId, { publicToken: token }, on ? "influencer_kit.share" : "influencer_kit.unshare", { shared: on }, dbx);
  return token;
}

export async function saveKitPitch(ctx: AccessContext, establishmentId: string, pitch: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = pitch.trim();
  if (t.length > 400) throw new InfluenceError("400 caractères au plus.");
  await upsertKit(ctx, establishmentId, { pitch: t }, "influencer_kit.pitch", { pitch: t.slice(0, 120) }, dbx);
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
    } catch (e) { throw new InfluenceError(e instanceof Error ? e.message : "Photo refusée."); }
  }
  await upsertKit(ctx, establishmentId, { photoIds: ids }, "influencer_kit.photos", { count: ids.length }, dbx);
  return ids.length;
}

export async function removeKitPhoto(ctx: AccessContext, establishmentId: string, photoId: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const kit = await getKit(ctx, establishmentId, dbx);
  // Plus aucune photo choisie : les photos les plus récentes de l'établissement reviennent toutes seules.
  const ids = kit.photoIds.filter((id) => id !== photoId);
  await upsertKit(ctx, establishmentId, { photoIds: ids }, "influencer_kit.photo_remove", { photoId }, dbx);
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

/** Page du QR code d'un influenceur (sans session) : le restaurant, recommandé par l'influenceur. */
export async function publicLanding(token: string, dbx: DB = defaultDb) {
  if (!tokenRe.test(token)) return null;
  const [r] = await dbx.select({ name: I.name, handle: I.handle, est: I.establishmentId, org: I.organizationId, code: I.code }).from(I)
    .where(and(eq(I.qrToken, token), isNull(I.archivedAt)));
  if (!r) return null;
  const info = await establishmentInfo(r.org, r.est, dbx);
  if (!info) return null;
  const [k] = await dbx.select({ token: K.publicToken, photoIds: K.photoIds }).from(K).where(and(eq(K.establishmentId, r.est), eq(K.organizationId, r.org)));
  const photos = k?.token ? (await kitPhotoIds(r.org, r.est, k.photoIds, dbx)).slice(0, 3) : [];
  return { by: r.handle ? `@${r.handle}` : r.name, code: r.code, info, kitToken: k?.token ?? null, photos };
}

/** Logo pour la page du QR code d'un influenceur. */
export async function landingLogo(token: string, dbx: DB = defaultDb) {
  if (!tokenRe.test(token)) return null;
  const [r] = await dbx.select({ est: I.establishmentId, org: I.organizationId }).from(I).where(and(eq(I.qrToken, token), isNull(I.archivedAt)));
  return r ? logoBytes(r.org, r.est, dbx) : null;
}

/** Logo pour l'aperçu (personne connectée). */
export async function kitLogoForPreview(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return logoBytes(ctx.organizationId, establishmentId, dbx);
}

