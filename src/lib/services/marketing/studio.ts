/**
 * Studio de visuels : charte graphique par établissement et visuels enregistrés (menu du jour, plat, événement, avis).
 * Droits : `marketing.view` (voir), `marketing.manage` (créer, modifier, supprimer, régler la charte).
 * Le dessin et l'export PNG se font dans le navigateur : ALTAIR ne publie rien et n'appelle aucun service externe.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  DEFAULT_BRAND_COLORS,
  isFont,
  isFormat,
  isHexColor,
  isTemplate,
  parseContent,
  visualTitle,
  type Brand,
  type StudioFormat,
  type StudioTemplate,
} from "@/lib/studio/rules";
import { sourceLabel } from "@/lib/reputation/rules";
import { isPosterFont } from "@/lib/typo/rules";
import { posterFontOf, type BrandKit } from "@/lib/charte/rules";
import { Money } from "@/lib/finance/money";
import { writeAudit } from "@/lib/services/core/audit";
import { sniffMime } from "@/lib/services/team/employee-space";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addMediaUnchecked, markMediaUsedUnchecked, recipePhotos } from "@/lib/services/marketing/media";
import { DomainError } from "@/lib/errors";

export class StudioError extends DomainError {}
const B = schema.studioBrands;
const V = schema.studioVisuals;
export const MAX_STUDIO_IMAGE_BYTES = 5 * 1024 * 1024;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function checkImage(bytes: Uint8Array, what: string) {
  if (!bytes.length) throw new StudioError(`Choisissez ${what}.`);
  if (bytes.length > MAX_STUDIO_IMAGE_BYTES)
    throw new StudioError(`${what[0]!.toUpperCase()}${what.slice(1)} trop lourde : 5 Mo au maximum.`);
  const mime = sniffMime(bytes);
  if (!mime || !mime.startsWith("image/"))
    throw new StudioError(`${what[0]!.toUpperCase()}${what.slice(1)} doit être une image JPEG, PNG ou WebP.`);
  return mime;
}

/* ──────────────── Charte graphique ──────────────── */

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Texte trop long (${max} caractères au plus)`)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const brandSchema = z.object({
  displayName: opt(60),
  handle: opt(40)
    .transform((v) => (v ? v.replace(/^@+/, "") : null))
    .refine(
      (v) => v === null || /^[A-Za-z0-9._]{1,30}$/.test(v),
      "Compte Instagram invalide (lettres, chiffres, point et tiret bas)",
    ),
  contact: opt(80),
  background: z.string().trim().toLowerCase().refine(isHexColor, "Couleur de fond invalide"),
  primary: z.string().trim().toLowerCase().refine(isHexColor, "Couleur principale invalide"),
  text: z.string().trim().toLowerCase().refine(isHexColor, "Couleur du texte invalide"),
  font: z.string().refine(isFont, "Police invalide"),
  /** v0.405 : polices des affiches (textes, titre) ; absentes = déduites de `font`. */
  posterFont: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isPosterFont(v), "Police invalide"),
  posterFontTitre: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isPosterFont(v), "Police du titre invalide"),
});
export type BrandInput = z.input<typeof brandSchema>;

/** Charte de l'établissement ; valeurs par défaut tant qu'elle n'a pas été réglée. */
export async function getBrand(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<Brand & { configured: boolean; establishmentName: string; displayName: string | null; kit: BrandKit }> {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [b] = await dbx
    .select({
      displayName: B.displayName,
      handle: B.handle,
      contact: B.contact,
      background: B.background,
      primary: B.primary,
      text: B.text,
      font: B.font,
      logoMime: B.logoMime,
      posterFont: B.posterFont,
      posterFontTitre: B.posterFontTitre,
    })
    .from(B)
    .where(and(eq(B.establishmentId, e.id), eq(B.organizationId, ctx.organizationId)));
  const contactDefault = [e.addressLine, e.city].filter(Boolean).join(", ") || null;
  const brand = {
    name: b?.displayName ?? e.name,
    handle: b?.handle ?? null,
    contact: b ? b.contact : contactDefault,
    background: b?.background ?? DEFAULT_BRAND_COLORS.background,
    primary: b?.primary ?? DEFAULT_BRAND_COLORS.primary,
    text: b?.text ?? DEFAULT_BRAND_COLORS.text,
    font: b && isFont(b.font) ? b.font : ("classique" as const),
    hasLogo: !!b?.logoMime,
  };
  const posterFont = posterFontOf(brand.font, b?.posterFont);
  const titre = b?.posterFontTitre && isPosterFont(b.posterFontTitre) ? b.posterFontTitre : null;
  return {
    ...brand,
    configured: !!b,
    establishmentName: e.name,
    displayName: b?.displayName ?? null,
    kit: {
      configured: !!b,
      background: brand.background,
      primary: brand.primary,
      text: brand.text,
      posterFont,
      posterFontTitre: titre,
      hasLogo: brand.hasLogo,
    },
  };
}

/** Enregistre la charte. `logo` : nouvelle image, « remove » pour la retirer, absent pour la garder. */
export async function saveBrand(
  ctx: AccessContext,
  establishmentId: string,
  input: BrandInput,
  logo?: Uint8Array | "remove",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const v = brandSchema.parse(input);
  const logoSet =
    logo === "remove"
      ? { logo: null, logoMime: null }
      : logo
        ? { logo: Buffer.from(logo), logoMime: checkImage(logo, "une image de logo") }
        : {};
  const values = { ...v, font: v.font as string, ...logoSet, updatedBy: ctx.userId, updatedAt: new Date() };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(B)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: B.establishmentId, set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "studio.brand_save",
      entityType: "establishment",
      entityId: e.id,
      after: { ...v, logo: logo === "remove" ? "retiré" : logo ? "remplacé" : "inchangé" },
    });
  });
}

export async function readStudioLogo(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(establishmentId)) throw new StudioError("Logo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, establishmentId, dbx);
  const [b] = await dbx
    .select({ logo: B.logo, mime: B.logoMime })
    .from(B)
    .where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, ctx.organizationId)));
  if (!b?.logo || !b.mime) throw new StudioError("Logo introuvable.", { code: "introuvable" });
  return { data: b.logo, mime: b.mime };
}

/* ──────────────── Visuels ──────────────── */

const visualCols = {
  id: V.id,
  establishmentId: V.establishmentId,
  template: V.template,
  format: V.format,
  title: V.title,
  content: V.content,
  caption: V.caption,
  hasPhoto: sql<boolean>`${V.photo} IS NOT NULL`,
  createdAt: V.createdAt,
  updatedAt: V.updatedAt,
};

export async function listVisuals(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  return dbx
    .select({ ...visualCols, establishmentName: schema.establishments.name })
    .from(V)
    .innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
    .where(and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, establishmentIds)))
    .orderBy(desc(V.updatedAt))
    .limit(200);
}

export async function getVisual(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(id)) throw new StudioError("Visuel introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select(visualCols)
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!r) throw new StudioError("Visuel introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export type VisualInput = {
  id?: string | null;
  establishmentId: string;
  template: string;
  format: string;
  content: unknown;
  caption?: string | null;
  /** Nouvelle photo, « remove » pour la retirer, absent pour la garder. */
  photo?: Uint8Array | "remove";
};

/** Crée ou met à jour un visuel ; le contenu est validé selon le modèle. Rend l'identifiant. */
export async function saveVisual(ctx: AccessContext, input: VisualInput, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  if (!isTemplate(input.template)) throw new StudioError("Modèle invalide.");
  if (!isFormat(input.format)) throw new StudioError("Format invalide.");
  const template: StudioTemplate = input.template,
    format: StudioFormat = input.format;
  const content = parseContent(template, input.content);
  const caption = (input.caption ?? "").trim().slice(0, 2200) || null;
  const photo =
    input.photo === "remove"
      ? { photo: null, photoMime: null }
      : input.photo
        ? { photo: Buffer.from(input.photo), photoMime: checkImage(input.photo, "une photo") }
        : {};
  if (photo.photo !== undefined && template !== "plat" && template !== "evenement")
    throw new StudioError("Ce modèle n'utilise pas de photo.");
  const title = visualTitle(content);
  return dbx.transaction(async (tx) => {
    // Toute photo posée dans le Studio rejoint la médiathèque (une seule fois par image) et y compte comme un emploi.
    if (input.photo && input.photo !== "remove") {
      const m = await addMediaUnchecked(tx, ctx, {
        bytes: input.photo,
        title,
        tags: [template === "plat" ? "plat" : "événement"],
        source: "studio",
        establishmentId: input.establishmentId,
      });
      await markMediaUsedUnchecked(tx, ctx, m.id);
    }
    if (input.id) {
      const before = await getVisual(ctx, input.id, tx);
      if (before.template !== template)
        throw new StudioError("Le modèle d'un visuel ne change pas : créez-en un nouveau.");
      if (before.establishmentId !== input.establishmentId)
        throw new StudioError("Le visuel appartient à un autre établissement.");
      await tx
        .update(V)
        .set({
          format,
          title,
          content: content.data as Record<string, unknown>,
          caption,
          ...photo,
          updatedAt: new Date(),
        })
        .where(and(eq(V.id, before.id), eq(V.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "studio.visual_update",
        entityType: "studio_visual",
        entityId: before.id,
        before: { title: before.title, format: before.format },
        after: { title, format, photo: input.photo === "remove" ? "retirée" : input.photo ? "remplacée" : "inchangée" },
      });
      return before.id;
    }
    await requireEstablishment(ctx, input.establishmentId, tx);
    const [r] = await tx
      .insert(V)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        template,
        format,
        title,
        content: content.data as Record<string, unknown>,
        caption,
        ...photo,
        createdBy: ctx.userId,
      })
      .returning({ id: V.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "studio.visual_create",
      entityType: "studio_visual",
      entityId: r!.id,
      after: { template, format, title, photo: !!photo.photo },
    });
    return r!.id;
  });
}

/** Copie d'un visuel (même contenu et photo) pour repartir d'un modèle déjà réglé, par exemple le menu de la veille. */
export async function duplicateVisual(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const src = await getVisual(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(V)
      .select(
        tx
          .select({
            id: sql`gen_random_uuid()`.as("id"),
            organizationId: V.organizationId,
            establishmentId: V.establishmentId,
            template: V.template,
            format: V.format,
            title: sql`left(${V.title} || ' (copie)', 120)`.as("title"),
            content: V.content,
            caption: V.caption,
            photoMime: V.photoMime,
            photo: V.photo,
            createdBy: sql`${ctx.userId}::uuid`.as("created_by"),
            createdAt: sql`now()`.as("created_at"),
            updatedAt: sql`now()`.as("updated_at"),
          })
          .from(V)
          .where(and(eq(V.id, src.id), eq(V.organizationId, ctx.organizationId))),
      )
      .returning({ id: V.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "studio.visual_duplicate",
      entityType: "studio_visual",
      entityId: r!.id,
      after: { from: src.id },
    });
    return r!.id;
  });
}

export async function deleteVisual(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const before = await getVisual(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(V).where(and(eq(V.id, before.id), eq(V.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "studio.visual_delete",
      entityType: "studio_visual",
      entityId: before.id,
      before: { title: before.title, template: before.template },
    });
  });
}

export async function readStudioPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const v = await getVisual(ctx, id, dbx);
  const [p] = await dbx
    .select({ data: V.photo, mime: V.photoMime })
    .from(V)
    .where(and(eq(V.id, v.id), eq(V.organizationId, ctx.organizationId)));
  if (!p?.data || !p.mime) throw new StudioError("Photo introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}

/* ──────────────── Données reprises d'ALTAIR ──────────────── */

/**
 * Plats des fiches techniques (nom, catégorie, prix de vente TTC) et beaux avis (4-5 ★ avec texte) pour remplir un visuel
 * en un geste. Chaque source n'est proposée qu'avec le droit correspondant.
 */
export async function studioSources(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const R = schema.recipes,
    RV = schema.reviews;
  const recipes = hasPermission(ctx, "recipes.view")
    ? await dbx
        .select({ id: R.id, name: R.name, course: R.course, priceTtc: R.sellingPriceTtc })
        .from(R)
        .where(and(eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt)))
        .orderBy(R.course, R.name)
        .limit(300)
    : [];
  const since = new Date(`${today}T00:00:00Z`);
  since.setUTCFullYear(since.getUTCFullYear() - 2);
  const reviews = hasPermission(ctx, "reviews.view")
    ? (
        await dbx
          .select({
            id: RV.id,
            rating: RV.rating,
            author: RV.author,
            text: RV.text,
            source: RV.source,
            reviewedOn: RV.reviewedOn,
          })
          .from(RV)
          .where(
            and(
              eq(RV.organizationId, ctx.organizationId),
              eq(RV.establishmentId, establishmentId),
              gte(RV.rating, 4),
              isNotNull(RV.text),
              gte(RV.reviewedOn, since.toISOString().slice(0, 10)),
            ),
          )
          .orderBy(desc(RV.rating), desc(RV.reviewedOn))
          .limit(50)
      ).map((r) => ({ ...r, sourceLabel: sourceLabel(r.source) }))
    : [];
  // Photos : celle du plat (fiche technique) et la médiathèque de l'établissement, les moins utilisées récemment d'abord.
  const photos = await recipePhotos(
    ctx,
    recipes.map((r) => r.id),
    dbx,
  );
  const M = schema.mediaAssets;
  const media = await dbx
    .select({ id: M.id, title: M.title, usedCount: M.usedCount, lastUsedAt: M.lastUsedAt })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        isNull(M.archivedAt),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
      ),
    )
    .orderBy(sql`${M.lastUsedAt} ASC NULLS FIRST`, desc(M.createdAt))
    .limit(100);
  return {
    recipes: recipes.map((r) => ({
      ...r,
      priceTtc: r.priceTtc ? Money.of(r.priceTtc).round().toFixed() : null,
      photoUrl: photos.has(r.id) ? `/media/${photos.get(r.id)}` : null,
    })),
    reviews,
    media: media.map((m) => ({ id: m.id, title: m.title, url: `/media/${m.id}`, usedCount: m.usedCount })),
  };
}
