import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { and, eq, inArray, sql, isNull, asc, or, ne, gt } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  formatOf,
  type Brand,
  isTemplate,
  type StudioTemplate,
  DEFAULT_BRAND_COLORS,
  isFont,
} from "@/lib/studio/rules";
import { EDITABLE_STATUSES, IG_FEED_RATIO, type SocialStatus, isRenderFormat, pngSize } from "@/lib/social/rules";
import { photoSubject } from "@/lib/google-posts/rules";
import { renderVisualPng } from "@/lib/social/render";
import { writeAudit } from "@/lib/services/core/audit";
import { publicPhoto } from "@/lib/images/public-photo";
import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { dishStillServed, namesAnotherPlace } from "@/lib/services/marketing/post-facts";
import { requireEstablishment } from "@/lib/services/core/scope";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import {
  getPostRow,
  SocialError,
  MAX_POST_IMAGE_BYTES,
  P,
  M,
  V,
  PHOTO_MIMES,
} from "@/lib/services/marketing/social-commun";

/** Image PNG dessinée par le navigateur à partir du visuel : taille exacte du format vérifiée sur les octets. */
export async function attachPostImage(ctx: AccessContext, id: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!EDITABLE_STATUSES.includes(before.status as SocialStatus))
    throw new SocialError("Cette publication n'est plus modifiable.");
  if (!before.imageFormat || !isRenderFormat(before.imageFormat)) throw new SocialError("Format d'image invalide.");
  if (!bytes.length || bytes.length > MAX_POST_IMAGE_BYTES)
    throw new SocialError("Image vide ou trop lourde (8 Mo au plus).");
  const size = pngSize(bytes),
    f = formatOf(before.imageFormat);
  if (!size) throw new SocialError("L'image doit être un PNG.");
  if (size.w !== f.w || size.h !== f.h)
    throw new SocialError(`Image de ${size.w}×${size.h} : ${f.w}×${f.h} attendu pour ce format.`);
  await dbx.transaction(async (tx) => {
    // Parue ou annulée pendant l'envoi du fichier : l'image parue reste celle que l'on a vue (C12-383).
    const [row] = await tx
      .update(P)
      .set({ image: Buffer.from(bytes), imageMime: "image/png", updatedAt: new Date() })
      .where(
        and(eq(P.id, before.id), eq(P.organizationId, ctx.organizationId), inArray(P.status, [...EDITABLE_STATUSES])),
      )
      .returning({ id: P.id });
    if (!row) throw new SocialError("Cette publication n'est plus modifiable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_image",
      entityType: "social_post",
      entityId: before.id,
      after: { bytes: bytes.length, format: before.imageFormat },
    });
  });
}

export async function readPostImage(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const r = await getPostRow(ctx, id, dbx);
  const [p] = await dbx
    .select({ data: P.image, mime: P.imageMime })
    .from(P)
    .where(and(eq(P.id, r.id), eq(P.organizationId, ctx.organizationId)));
  if (!p?.data || !p.mime) throw new SocialError("Image introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}

/**
 * Image en JPEG (Instagram n'accepte que le JPEG), réduite à 1 440 px de large au plus. null si illisible. `feed` : pour le
 * fil Instagram, qui refuse tout ce qui sort de 4:5 à 1,91:1 (erreur 36003), donc une photo d'iPhone prise debout (3:4).
 */
export async function toJpeg(data: Buffer, mime: string, feed = false): Promise<Buffer | null> {
  const p = await publicPhoto(data, mime, {
    maxBytes: MAX_POST_IMAGE_BYTES,
    maxWidth: 1440,
    quality: 90,
    png: false,
    ...(feed ? { ratio: IG_FEED_RATIO } : {}),
  });
  return p?.data ?? null;
}

/**
 * Image lue par Meta au moment de la publication (adresse publique non devinable), toujours en JPEG. Servie seulement pour
 * une publication planifiée ou publiée ; jamais pour un brouillon à valider ou une publication annulée. `n` : rang de la
 * photo (carrousel), à partir de 1. `feed` : cadrage accepté par le fil Instagram.
 */
export async function readPublicPostImage(token: string, n = 1, dbx: DB = defaultDb, feed = false) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token) || !Number.isInteger(n) || n < 1 || n > 10) return null;
  const [p] = await dbx
    .select({ organizationId: P.organizationId, data: P.image, mime: P.imageMime, mediaIds: P.mediaIds })
    .from(P)
    .where(and(eq(P.publicToken, token), inArray(P.status, ["planifie", "publie", "partiel"])));
  if (!p) return null;
  let raw: { data: Buffer; mime: string } | null = null;
  if (p.mediaIds.length) {
    const id = p.mediaIds[n - 1];
    if (!id) return null;
    const [m] = await dbx
      .select({ data: M.data, mime: M.mime })
      .from(M)
      .where(and(eq(M.id, id), eq(M.organizationId, p.organizationId)));
    raw = m ?? null;
  } else if (n === 1 && p.data && p.mime) raw = { data: p.data, mime: p.mime };
  if (!raw) return null;
  const jpeg = await toJpeg(raw.data, raw.mime, feed);
  return jpeg ? { data: jpeg, mime: "image/jpeg" } : null;
}

/**
 * Publications dont l'image n'est pas encore dessinée, avec ce qu'il faut au navigateur pour la dessiner
 * (contenu du visuel, charte, adresses de la photo et du logo). Seulement pour qui peut modifier.
 */
export async function postsNeedingImage(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx
    .select({
      id: P.id,
      establishmentId: P.establishmentId,
      format: P.imageFormat,
      visualId: V.id,
      template: V.template,
      content: V.content,
      hasPhoto: sql<boolean>`${V.photo} IS NOT NULL`,
      visualUpdatedAt: V.updatedAt,
    })
    .from(P)
    .innerJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        isNull(P.image),
        inArray(P.status, [...EDITABLE_STATUSES]),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(20);
  const brands = new Map<string, Brand>();
  for (const id of new Set(rows.map((r) => r.establishmentId)))
    brands.set(id, await loadBrand(ctx.organizationId, id, dbx));
  return rows
    .filter((r) => r.format && isRenderFormat(r.format) && isTemplate(r.template))
    .map((r) => ({
      id: r.id,
      format: r.format as "carre" | "portrait" | "facebook" | "story",
      template: r.template as StudioTemplate,
      content: r.content,
      brand: brands.get(r.establishmentId)!,
      photoUrl: r.hasPhoto ? `/studio/photo/${r.visualId}?v=${r.visualUpdatedAt.getTime()}` : null,
      logoUrl: brands.get(r.establishmentId)!.hasLogo ? `/studio/logo/${r.establishmentId}` : null,
    }));
}

/**
 * Images que le serveur n'a pas su dessiner : laissées de côté une heure, elles prenaient les places des autres (C12-092).
 * Seul un dessin raté compte, pas une coupure de la base, et un visuel corrigé depuis est redessiné tout de suite (C12-098).
 */
const dessinsRates = new Map<string, { le: number; visuel: number }>();
const DESSIN_REESSAI_MS = 3_600_000;

/**
 * Dessine côté serveur les images manquantes (publications automatiques ou programmées non encore dessinées).
 * Rend le nombre d'images enregistrées ; 0 si le dessin serveur n'est pas disponible (le navigateur prend le relais).
 */
export async function renderPendingImages(
  dbx: DB = defaultDb,
  opts: { postId?: string; limit?: number } = {},
): Promise<number> {
  for (const [id, { le }] of dessinsRates) if (Date.now() - le > DESSIN_REESSAI_MS) dessinsRates.delete(id);
  const rates = opts.postId ? [] : [...dessinsRates];
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      format: P.imageFormat,
      template: V.template,
      content: V.content,
      photo: V.photo,
      visuel: V.updatedAt,
    })
    .from(P)
    .innerJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        isNull(P.image),
        inArray(P.status, [...EDITABLE_STATUSES]),
        opts.postId ? eq(P.id, opts.postId) : undefined,
        ...rates.map(([id, { visuel }]) => or(ne(P.id, id), gt(V.updatedAt, new Date(visuel + 1)))),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(opts.limit ?? 20);
  let n = 0;
  for (const r of rows) {
    if (!r.format || !isRenderFormat(r.format) || !isTemplate(r.template)) continue;
    try {
      const brand = await loadBrand(r.organizationId, r.establishmentId, dbx);
      const [b] = brand.hasLogo
        ? await dbx
            .select({ logo: schema.studioBrands.logo })
            .from(schema.studioBrands)
            .where(eq(schema.studioBrands.establishmentId, r.establishmentId))
        : [];
      let png: Awaited<ReturnType<typeof renderVisualPng>>;
      try {
        png = await renderVisualPng({
          template: r.template,
          format: r.format,
          content: r.content,
          brand,
          photo: r.photo ?? null,
          logo: b?.logo ?? null,
        });
        if (!png) return n; // dessin serveur indisponible : inutile d'essayer les suivantes
        const size = pngSize(png),
          f = formatOf(r.format);
        if (!size || size.w !== f.w || size.h !== f.h) throw new Error(`taille ${size?.w}x${size?.h}`);
      } catch (e) {
        dessinsRates.set(r.id, { le: Date.now(), visuel: r.visuel.getTime() });
        throw e;
      }
      await dbx.transaction(async (tx) => {
        const done = await tx
          .update(P)
          .set({ image: png, imageMime: "image/png", updatedAt: new Date() })
          .where(and(eq(P.id, r.id), isNull(P.image)))
          .returning({ id: P.id });
        if (done.length) {
          await writeAudit(tx, {
            organizationId: r.organizationId,
            userId: null,
            action: "social.post_image",
            entityType: "social_post",
            entityId: r.id,
            after: { bytes: png.length, format: r.format, renderer: "serveur" },
          });
          n++;
        }
      });
      dessinsRates.delete(r.id);
    } catch (e) {
      console.error("[réseaux sociaux] dessin de l'image", r.id, e);
    }
  }
  return n;
}

export async function loadBrand(organizationId: string, establishmentId: string, dbx: DB): Promise<Brand> {
  const B = schema.studioBrands;
  const [e] = await dbx
    .select({
      name: schema.establishments.name,
      addressLine: schema.establishments.addressLine,
      city: schema.establishments.city,
    })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  const [b] = await dbx
    .select(sansFichiers(B))
    .from(B)
    .where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, organizationId)));
  return {
    name: b?.displayName ?? e?.name ?? "",
    handle: b?.handle ?? null,
    contact: b ? b.contact : [e?.addressLine, e?.city].filter(Boolean).join(", ") || null,
    background: b?.background ?? DEFAULT_BRAND_COLORS.background,
    primary: b?.primary ?? DEFAULT_BRAND_COLORS.primary,
    text: b?.text ?? DEFAULT_BRAND_COLORS.text,
    font: b && isFont(b.font) ? b.font : "classique",
    hasLogo: !!b?.logoMime,
  };
}

/**
 * Photos de la photothèque pour Instagram et Facebook (même base que Google, sans les photos de produits) : d'abord celles
 * jamais publiées sur les réseaux pour cet établissement, puis celles dont la dernière publication est la plus ancienne.
 * Une photo proposée par ALTAIR puis écartée reprend son tour après les autres (`lastTurn`) : elle revenait au créneau
 * suivant, et ainsi de suite (C04-233). `lastUse` ne compte que ce qui est paru, `prevue`
 * ce qui attend : un envoi en échec se lisait « Publiée le » (C04-467).
 */
export async function socialPhotoQueue(organizationId: string, establishmentId: string, dbx: DB, limit: number) {
  // Dernière publication de chaque photo, calculée une fois pour toutes (et non photo par photo).
  const uses = sql`(SELECT u.media_id, max(coalesce(sp.published_at, sp.scheduled_at)) FILTER (WHERE sp.status IN ('publie', 'partiel')) AS last_use, min(sp.scheduled_at) FILTER (WHERE sp.status IN ('a_valider', 'planifie')) AS prevue, max(sp.scheduled_at) AS last_turn FROM social_posts sp CROSS JOIN LATERAL unnest(sp.media_ids) AS u(media_id) WHERE sp.organization_id = ${organizationId} AND sp.establishment_id = ${establishmentId} AND (sp.status <> 'annule' OR (sp.source = 'photo' AND sp.source_key IS NOT NULL)) GROUP BY u.media_id) AS uses`;
  const lastUse = sql<Date | null>`uses.last_use`,
    prevue = sql<Date | null>`uses.prevue`,
    lastTurn = sql<Date | null>`uses.last_turn`;
  return dbx
    .select({ id: M.id, title: M.title, createdAt: M.createdAt, lastUse, prevue, lastTurn })
    .from(M)
    .leftJoin(uses, sql`uses.media_id = ${M.id}`)
    .where(
      and(
        eq(M.organizationId, organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        dishStillServed,
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
      ),
    )
    .orderBy(sql`${lastTurn} ASC NULLS FIRST`, asc(M.createdAt), asc(M.id))
    .limit(limit);
}

/** Page « Mes photos » d'Instagram et Facebook : photos dans l'ordre où ALTAIR les prendra, et dernière publication. */
export async function socialPhotoLibrary(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await socialPhotoQueue(ctx.organizationId, e.id, dbx, PHOTO_LIBRARY_MAX);
  const elsewhere = await namesAnotherPlace(ctx.organizationId, e.id, dbx);
  const cut = await photosCoupees(
    ctx.organizationId,
    rows.map((r) => r.id),
    dbx,
  );
  let turn = 0;
  const photos = rows.map((r) => ({
    id: r.id,
    title: r.title,
    subject: photoSubject(r.title),
    url: `/media/${r.id}`,
    lastUse: r.lastUse ? new Date(r.lastUse) : null,
    prevue: r.prevue ? new Date(r.prevue) : null,
    createdAt: r.createdAt,
    /** Ordre où ALTAIR les prendra ; null : le titre nomme un autre restaurant du compte, elle ne part jamais seule (C21-288). */
    rank: cut.has(r.id) || elsewhere(r.title) ? null : ++turn,
    /** Fichier incomplet : montrée dans « Mes photos », jamais proposée à la publication (C04-465). */
    coupee: cut.has(r.id),
  }));
  return { photos, unused: photos.filter((p) => !p.lastUse && !p.prevue && !p.coupee).length };
}
