import { anyUuid } from "@/lib/db/uuid-list";
import { PHOTO_LIBRARY_MAX, PICKER_MAX } from "@/lib/social/photo-order";
import { eq, and, inArray, isNotNull, sql, isNull, ne, or, asc, notInArray } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { photoSubject } from "@/lib/google-posts/rules";
import { isTemplate, formatOf } from "@/lib/studio/rules";
import { renderVisualPng } from "@/lib/social/render";
import { dishStillServed, namesAnotherPlace } from "@/lib/services/marketing/post-facts";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadBrand } from "@/lib/services/marketing/social-images";
import { publicPhoto } from "@/lib/images/public-photo";
import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { getPostRow, P, GooglePostError, M } from "@/lib/services/marketing/google-posts-commun";

export async function renderImage(
  organizationId: string,
  establishmentId: string,
  v: { template: string; format: string; content: unknown; photo: Buffer | null },
  dbx: DB,
) {
  if (!isTemplate(v.template)) return null;
  const brand = await loadBrand(organizationId, establishmentId, dbx);
  const [b] = brand.hasLogo
    ? await dbx
        .select({ logo: schema.studioBrands.logo })
        .from(schema.studioBrands)
        .where(eq(schema.studioBrands.establishmentId, establishmentId))
    : [];
  try {
    return await renderVisualPng({
      template: v.template,
      format: formatOf(v.format).code,
      content: v.content,
      brand,
      photo: v.photo ?? null,
      logo: b?.logo ?? null,
    });
  } catch (e) {
    console.error("[actualités Google] dessin", e);
    return null;
  }
}

export async function readGooglePostImage(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const r = await getPostRow(ctx, id, dbx);
  const [p] = await dbx
    .select({ data: P.image, mime: P.imageMime })
    .from(P)
    .where(and(eq(P.id, r.id), eq(P.organizationId, ctx.organizationId)));
  if (!p?.data || !p.mime) throw new GooglePostError("Image introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}

/** Image lue par Google au moment de la publication (adresse non devinable) : seulement planifiée, en cours de publication ou publiée. */
export async function readPublicGooglePostImage(token: string, dbx: DB = defaultDb) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const [p] = await dbx
    .select({ data: P.image, mime: P.imageMime })
    .from(P)
    .where(and(eq(P.publicToken, token), inArray(P.status, ["planifie", "publishing", "publie"]), isNotNull(P.image)));
  return p?.data && p.mime ? { data: p.data, mime: p.mime } : null;
}

/* ──────────────── Photos de la photothèque (v0.280) ──────────────── */

const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];
/** Taille maximale envoyée à Google (5 Mo) ; au-delà, ou plus large que 2 000 px, la photo est réduite en JPEG. */
const PHOTO_MAX_BYTES = 5 * 1024 * 1024,
  PHOTO_MAX_SIDE = 2000;

/**
 * Photos de l'établissement (et photos communes à l'organisation), sans les photos de produits du catalogue d'achats :
 * d'abord celles jamais publiées sur Google pour cet établissement (les plus anciennes déposées d'abord), puis celles dont la
 * dernière actualité est la plus ancienne. Une actualité écartée ou expirée n'a rien publié : sa photo reste libre. Jamais deux fois la même photo avant que toutes aient servi.
 */
export async function photoQueue(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  o: { unusedOnly: boolean; limit: number },
) {
  const lastUse = sql<Date | null>`(SELECT max(gp.scheduled_for) FROM google_posts gp WHERE gp.photo_media_id = ${M.id} AND gp.establishment_id = ${establishmentId} AND gp.status NOT IN ('annule', 'expire'))`;
  return dbx
    .select({ id: M.id, title: M.title, tags: M.tags, createdAt: M.createdAt })
    .from(M)
    .where(
      and(
        eq(M.organizationId, organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        dishStillServed,
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
        o.unusedOnly ? sql`${lastUse} IS NULL` : undefined,
      ),
    )
    .orderBy(sql`${lastUse} ASC NULLS FIRST`, asc(M.createdAt), asc(M.id))
    .limit(o.limit);
}

/**
 * Page « Mes photos » : photos utilisables pour les actualités de l'établissement, dans l'ordre où ALTAIR les prendra,
 * avec la date de leur dernière actualité Google et le sujet tiré du titre (null : nom de fichier, la photo sert d'image seulement).
 */
export async function googlePhotoLibrary(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const order = await photoQueue(ctx.organizationId, establishmentId, dbx, {
    unusedOnly: false,
    limit: PHOTO_LIBRARY_MAX,
  });
  const ids = order.map((p) => p.id);
  const uses = ids.length
    ? await dbx
        .select({
          id: P.photoMediaId,
          n: sql<number>`count(*)::int`,
          last: sql<Date | null>`max(coalesce(${P.publishedAt}, ${P.scheduledFor})) FILTER (WHERE ${P.status} IN ('publie', 'retire'))`,
          prevue: sql<Date | null>`min(${P.scheduledFor}) FILTER (WHERE ${P.status} IN ('brouillon', 'planifie', 'publishing'))`,
          published: sql<number>`count(*) FILTER (WHERE ${P.status} IN ('publie', 'retire'))::int`,
        })
        .from(P)
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, establishmentId),
            anyUuid(P.photoMediaId, ids),
            // Refusée par Google ou bloquée : rien n'a paru, elle se lisait « Utilisée 1 fois » (C04-467).
            notInArray(P.status, ["annule", "expire", "echec", "bloque"]),
          ),
        )
        .groupBy(P.photoMediaId)
    : [];
  const byId = new Map(uses.map((u) => [u.id, u]));
  // Les trois prochaines photos réellement utilisables (une photo trop petite ou illisible est signalée et sautée).
  const elsewhere = await namesAnotherPlace(ctx.organizationId, establishmentId, dbx);
  const rejected = new Set<string>(),
    next: string[] = [];
  const cut = await photosCoupees(ctx.organizationId, ids, dbx);
  for (const p of order) {
    if (next.length >= 3 || rejected.size >= 10) break;
    if (cut.has(p.id) || elsewhere(p.title)) continue;
    if (await photoUsable(ctx.organizationId, p.id, dbx)) next.push(p.id);
    else rejected.add(p.id);
  }
  const photos = order.map((p) => {
    const u = byId.get(p.id);
    const rank = next.indexOf(p.id);
    return {
      id: p.id,
      title: p.title,
      tags: p.tags,
      url: `/media/${p.id}`,
      subject: photoSubject(p.title),
      createdAt: p.createdAt,
      rank: rank < 0 ? null : rank + 1,
      unusable: cut.has(p.id) || rejected.has(p.id),
      /** Le titre nomme un autre restaurant du compte : jamais prise seule (C21-288). */
      otherPlace: elsewhere(p.title),
      posts: u?.n ?? 0,
      published: u?.published ?? 0,
      lastPostAt: u?.last ? new Date(u.last) : null,
      prevue: u?.prevue ? new Date(u.prevue) : null,
    };
  });
  return { photos, unused: photos.filter((p) => !p.posts && !cut.has(p.id)).length };
}

/** Photos proposées pour une actualité écrite à la main, les dernières ajoutées d'abord. `wanted` : photo demandée, proposée même ancienne. */
export async function googlePostPhotos(
  ctx: AccessContext,
  establishmentId: string,
  wanted: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const queue = await photoQueue(ctx.organizationId, establishmentId, dbx, {
    unusedOnly: false,
    limit: PHOTO_LIBRARY_MAX,
  });
  const cut = await photosCoupees(
    ctx.organizationId,
    queue.map((p) => p.id),
    dbx,
  );
  const all = queue.filter((p) => !cut.has(p.id));
  const photos = all
    .toSorted(
      (a, b) => Number(b.id === wanted) - Number(a.id === wanted) || b.createdAt.getTime() - a.createdAt.getTime(),
    )
    .slice(0, PICKER_MAX)
    .map((p) => ({ id: p.id, title: p.title }));
  return { photos, total: all.length };
}

/** Photo choisie par la personne : de ce restaurant (ou commune), pas retirée, et acceptée par Google. */
export async function chosenPhoto(organizationId: string, establishmentId: string, mediaId: string, dbx: DB) {
  const [m] = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(mediaId)
    ? await dbx
        .select({ id: M.id })
        .from(M)
        .where(
          and(
            eq(M.id, mediaId),
            eq(M.organizationId, organizationId),
            isNull(M.archivedAt),
            ne(M.source, "produit"),
            or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
          ),
        )
    : [];
  if (!m) throw new GooglePostError("Cette photo n'est plus disponible : choisissez-en une autre.");
  const image = await photoImage(organizationId, m.id, dbx);
  if (!image)
    throw new GooglePostError(
      "Google refuse cette photo : trop petite (moins de 250 pixels) ou incomplète. Rien n'est enregistré.",
    );
  return { photoMediaId: m.id, image: image.data, imageMime: image.mime };
}

/** L'image d'une photo ne change jamais : la réponse est gardée, au lieu de décoder trois photos à chaque ouverture. */
const usable = new Map<string, boolean>();
export async function photoUsable(organizationId: string, mediaId: string, dbx: DB) {
  const known = usable.get(mediaId);
  if (known !== undefined) return known;
  const ok = !!(await photoImage(organizationId, mediaId, dbx));
  if (usable.size >= 5000) usable.clear();
  usable.set(mediaId, ok);
  return ok;
}

/** Photo prête pour Google : JPEG ou PNG de 5 Mo au plus, sans lieu ni date de prise de vue (`publicPhoto`). null si illisible. */
export async function photoImage(
  organizationId: string,
  mediaId: string,
  dbx: DB,
): Promise<{ data: Buffer; mime: string } | null> {
  const [m] = await dbx
    .select({ data: M.data, mime: M.mime })
    .from(M)
    .where(and(eq(M.id, mediaId), eq(M.organizationId, organizationId)));
  // Google refuse les images de moins de 250 px.
  return m
    ? publicPhoto(m.data, m.mime, {
        maxBytes: PHOTO_MAX_BYTES,
        maxWidth: PHOTO_MAX_SIDE,
        maxHeight: PHOTO_MAX_SIDE,
        minSide: 250,
        quality: 88,
        png: true,
      })
    : null;
}
