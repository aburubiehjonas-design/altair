/**
 * Médiathèque (v0.164) : toutes les photos de l'organisation au même endroit, réutilisables par le Studio et les
 * publications. Elle se remplit seule : photo du plat posée sur une fiche technique (source « fiche »), photo posée dans
 * un visuel du Studio (source « studio »). L'envoi direct (source « upload ») reste possible.
 * Droits : voir = `marketing.view` ou `recipes.view` ; gérer = `marketing.manage` ; photo d'une fiche = `recipes.manage`.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { anyUuid } from "@/lib/db/uuid-list";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { photoCoupee } from "@/lib/images/photo-coupee";
import { makeThumbnail, thumbnailCache } from "@/lib/files/thumb";
import { connu } from "@/lib/format/dictionnaire";

export class MediaError extends DomainError {}
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export const MEDIA_SOURCES = {
  upload: "Envoyée",
  fiche: "Fiche technique",
  studio: "Studio",
  produit: "Photo de produit",
} as const;
export type MediaSource = keyof typeof MEDIA_SOURCES;
const M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

function canView(ctx: AccessContext) {
  if (!hasPermission(ctx, "marketing.view") && !hasPermission(ctx, "recipes.view"))
    throw new PermissionDeniedError("marketing.view");
}

/** Mots-clés : minuscules, sans doublon, 12 au plus, 30 caractères chacun. */
export function normalizeTags(raw: string | readonly string[] | null | undefined): string[] {
  const list = typeof raw === "string" ? raw.split(/[,;#\n]/) : (raw ?? []);
  return [...new Set(list.map((t) => t.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30)).filter(Boolean))].slice(
    0,
    12,
  );
}

function checkImage(bytes: Uint8Array) {
  if (!bytes.length) throw new MediaError("Choisissez une photo.");
  if (bytes.length > MAX_MEDIA_BYTES) throw new MediaError("Photo trop lourde : 5 Mo au maximum.");
  const mime = sniffMime(bytes);
  if (!mime || !["image/jpeg", "image/png", "image/webp"].includes(mime))
    throw new MediaError("La photo doit être une image JPEG, PNG ou WebP.");
  return mime;
}

/**
 * Ajoute une photo (ou rend celle déjà présente avec la même empreinte, complétée de ses nouveaux mots-clés).
 * Une photo rangée dans un autre restaurant devient commune : sinon celui qui la rajoute ne la voyait jamais dans ses photos.
 * Ne vérifie pas de droit : l'appelant l'a fait (Studio, fiche technique, envoi direct). Filtre organization_id conservé.
 */
export async function addMediaUnchecked(
  tx: Tx | DB,
  ctx: AccessContext,
  input: {
    bytes: Uint8Array;
    title: string;
    tags?: string[];
    source: MediaSource;
    establishmentId?: string | null;
    recipeId?: string | null;
  },
): Promise<{ id: string; created: boolean }> {
  const mime = checkImage(input.bytes);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const title = input.title.trim().slice(0, 120) || "Photo";
  const tags = normalizeTags(input.tags ?? []);
  const [found] = await tx
    .select({ id: M.id, tags: M.tags, recipeId: M.recipeId, establishmentId: M.establishmentId })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), eq(M.sha256, sha256)));
  if (found) {
    await tx
      .update(M)
      .set({
        tags: normalizeTags([...found.tags, ...tags]),
        archivedAt: null,
        ...(found.establishmentId && found.establishmentId !== (input.establishmentId ?? null)
          ? { establishmentId: null }
          : {}),
        ...(input.recipeId && !found.recipeId ? { recipeId: input.recipeId } : {}),
      })
      .where(eq(M.id, found.id));
    return { id: found.id, created: false };
  }
  const [r] = await tx
    .insert(M)
    .values({
      organizationId: ctx.organizationId,
      establishmentId: input.establishmentId ?? null,
      recipeId: input.recipeId ?? null,
      title,
      tags,
      source: input.source,
      mime,
      data: Buffer.from(input.bytes),
      size: input.bytes.length,
      sha256,
      createdBy: ctx.userId,
    })
    .onConflictDoNothing({ target: [M.organizationId, M.sha256] })
    .returning({ id: M.id });
  // Même photo rangée à l'instant par un autre envoi (deux téléphones, nouvel essai pendant le premier) : on reprend la sienne.
  return r ? { id: r.id, created: true } : addMediaUnchecked(tx, ctx, input);
}

/** Envoi direct dans la médiathèque. */
export async function uploadMedia(
  ctx: AccessContext,
  input: { bytes: Uint8Array; title?: string | null; tags?: string | null; establishmentId?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  // Les écrans le disent déjà au choix du fichier ; un envoi coupé en route n'entre pas non plus (C04-472).
  if (photoCoupee(input.bytes)) throw new MediaError("Photo arrivée incomplète. Choisissez-la à nouveau.");
  const est = input.establishmentId || null;
  if (est) await requireEstablishment(ctx, est, dbx);
  return dbx.transaction(async (tx) => {
    const r = await addMediaUnchecked(tx, ctx, {
      bytes: input.bytes,
      title: input.title ?? "Photo",
      tags: normalizeTags(input.tags),
      source: "upload",
      establishmentId: est,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: r.created ? "media.upload" : "media.reuse",
      entityType: "media_asset",
      entityId: r.id,
      after: { title: input.title, establishmentId: est },
    });
    return r;
  });
}

const listCols = {
  id: M.id,
  establishmentId: M.establishmentId,
  recipeId: M.recipeId,
  title: M.title,
  tags: M.tags,
  source: M.source,
  mime: M.mime,
  size: M.size,
  usedCount: M.usedCount,
  lastUsedAt: M.lastUsedAt,
  createdAt: M.createdAt,
  archivedAt: M.archivedAt,
};

/** Photos visibles : communes à l'organisation et celles des établissements accessibles. */
export async function listMedia(
  ctx: AccessContext,
  opts: { establishmentIds: string[]; tag?: string | null; source?: string | null; archived?: boolean },
  dbx: DB = defaultDb,
) {
  canView(ctx);
  for (const id of opts.establishmentIds) await requireEstablishment(ctx, id, dbx);
  const tag = opts.tag ? normalizeTags([opts.tag])[0] : null;
  const rows = await dbx
    .select({ ...listCols, recipeName: schema.recipes.name })
    .from(M)
    .leftJoin(schema.recipes, eq(schema.recipes.id, M.recipeId))
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        opts.establishmentIds.length
          ? or(isNull(M.establishmentId), inArray(M.establishmentId, opts.establishmentIds))
          : isNull(M.establishmentId),
        opts.archived ? sql`${M.archivedAt} IS NOT NULL` : isNull(M.archivedAt),
        tag ? sql`${tag} = ANY(${M.tags})` : undefined,
        opts.source && connu(MEDIA_SOURCES, opts.source) ? eq(M.source, opts.source) : undefined,
      ),
    )
    .orderBy(desc(M.createdAt))
    .limit(500);
  const tags = [...new Set(rows.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b, "fr"));
  return { items: rows, tags };
}

async function loadMedia(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MediaError("Photo introuvable.", { code: "introuvable" });
  const [m] = await dbx
    .select(listCols)
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  if (!m) throw new MediaError("Photo introuvable.", { code: "introuvable" });
  if (m.establishmentId) await requireEstablishment(ctx, m.establishmentId, dbx);
  return m;
}

/** Photo que la personne a le droit de voir, sans lire l'image elle-même. */
async function visibleMedia(ctx: AccessContext, id: string, dbx: DB) {
  // Photo d'un produit (v0.208) : visible aussi des achats et du stock, sans ouvrir le reste de la médiathèque.
  if (!hasPermission(ctx, "marketing.view") && !hasPermission(ctx, "recipes.view")) {
    if (!(hasPermission(ctx, "purchases.view") || hasPermission(ctx, "stock.view")) || !isUuid(id))
      throw new PermissionDeniedError("marketing.view");
    const [p] = await dbx
      .select({ itemId: M.itemId })
      .from(M)
      .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
    if (!p?.itemId) throw new PermissionDeniedError("marketing.view");
  } else canView(ctx);
  return loadMedia(ctx, id, dbx);
}

const mediaBytes = async (ctx: AccessContext, id: string, dbx: DB) => {
  const [d] = await dbx
    .select({ data: M.data })
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  return d!.data;
};

export async function readMedia(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const m = await visibleMedia(ctx, id, dbx);
  return { data: await mediaBytes(ctx, m.id, dbx), mime: m.mime };
}

const MEDIA_THUMB_WIDTH = 480;
/** Environ 25 Ko chacune : 10 Mo de mémoire au plus. L'image d'une photo ne change jamais, son identifiant suffit. */
const mediaThumbs = thumbnailCache(400);
/** Miniatures en cours : une grille ouverte deux fois ne décode pas deux fois la même photo. */
const thumbsRunning = new Map<string, Promise<Buffer | null>>();

/**
 * Miniature WebP d'une photo (480 px de large) pour les grilles de choix : 24 photos pesaient 28 Mo et demandaient 24 s en
 * 4G dans l'appli MARKETING (audit du 23/12). Mêmes droits que la photo entière. null si l'image est illisible.
 */
export async function readMediaThumb(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const m = await visibleMedia(ctx, id, dbx);
  const kept = mediaThumbs.get(m.id);
  if (kept) return { data: kept, mime: "image/webp" };
  let run = thumbsRunning.get(m.id);
  if (!run) {
    run = (async () => {
      const t = await makeThumbnail(await mediaBytes(ctx, m.id, dbx), m.mime, MEDIA_THUMB_WIDTH);
      if (t) mediaThumbs.set(m.id, t);
      return t;
    })().finally(() => thumbsRunning.delete(m.id));
    thumbsRunning.set(m.id, run);
  }
  const made = await run;
  return made ? { data: made, mime: "image/webp" } : null;
}

export async function updateMedia(
  ctx: AccessContext,
  id: string,
  /** `tags` absent : les étiquettes ne bougent pas. */
  input: { title: string; tags?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const m = await loadMedia(ctx, id, dbx);
  const title = input.title.trim().slice(0, 120);
  if (!title) throw new MediaError("Donnez un titre à la photo.");
  const tags = input.tags === undefined ? m.tags : normalizeTags(input.tags);
  await dbx.transaction(async (tx) => {
    await tx
      .update(M)
      .set({ title, tags })
      .where(and(eq(M.id, m.id), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "media.update",
      entityType: "media_asset",
      entityId: m.id,
      before: { title: m.title, tags: m.tags },
      after: { title, tags },
    });
  });
}

/** Photos retirées de « Mes photos », la dernière retirée d'abord : un geste de trop se rattrape (appli MARKETING, tour 22). */
export async function removedPhotos(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: M.id, title: M.title })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        isNotNull(M.archivedAt),
        ne(M.source, "produit"),
        inArray(M.mime, ["image/jpeg", "image/png", "image/webp"]),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
      ),
    )
    .orderBy(desc(M.archivedAt))
    .limit(30);
}

/** Archive (ou rétablit) une photo : elle n'est plus proposée, les visuels qui l'utilisent gardent leur copie. */
export async function setMediaArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const m = await loadMedia(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(M)
      .set({ archivedAt: archived ? new Date() : null })
      .where(and(eq(M.id, m.id), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "media.archive" : "media.restore",
      entityType: "media_asset",
      entityId: m.id,
    });
  });
}

/** Note un réemploi par le Studio (alimente l'anti-répétition). Ne vérifie pas de droit : appelé après saveVisual. */
export async function markMediaUsedUnchecked(tx: Tx | DB, ctx: AccessContext, id: string, at: Date = new Date()) {
  if (!isUuid(id)) return;
  await tx
    .update(M)
    .set({ usedCount: sql`${M.usedCount} + 1`, lastUsedAt: at })
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
}

/* ──────────────── Photo du plat (fiche technique) ──────────────── */

/** Photo principale de chaque fiche demandée : la plus récente reliée à la fiche et non archivée. */
export async function recipePhotos(
  ctx: AccessContext,
  recipeIds: string[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  if (!hasPermission(ctx, "recipes.view") && !hasPermission(ctx, "marketing.view")) return new Map();
  const ids = recipeIds.filter(isUuid);
  if (!ids.length) return new Map();
  const rows = await dbx
    .select({ id: M.id, recipeId: M.recipeId })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), anyUuid(M.recipeId, ids), isNull(M.archivedAt)))
    .orderBy(desc(M.createdAt));
  const out = new Map<string, string>();
  for (const r of rows) if (r.recipeId && !out.has(r.recipeId)) out.set(r.recipeId, r.id);
  return out;
}

/** Pose (ou remplace) la photo du plat d'une fiche ; l'ancienne reste dans la médiathèque. */
export async function setRecipePhoto(ctx: AccessContext, recipeId: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (!isUuid(recipeId)) throw new MediaError("Fiche introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ id: schema.recipes.id, name: schema.recipes.name, course: schema.recipes.course })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, recipeId), eq(schema.recipes.organizationId, ctx.organizationId)));
  if (!r) throw new MediaError("Fiche introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const res = await addMediaUnchecked(tx, ctx, {
      bytes,
      title: r.name,
      tags: ["plat", r.course],
      source: "fiche",
      recipeId: r.id,
    });
    // La photo choisie devient la principale : la plus récente reliée à la fiche.
    await tx
      .update(M)
      .set({ recipeId: r.id, createdAt: new Date() })
      .where(and(eq(M.id, res.id), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe.photo_set",
      entityType: "recipe",
      entityId: r.id,
      after: { mediaId: res.id },
    });
    return res.id;
  });
}

/** Détache la photo du plat (elle reste dans la médiathèque). */
export async function removeRecipePhoto(ctx: AccessContext, recipeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (!isUuid(recipeId)) throw new MediaError("Fiche introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .update(M)
      .set({ recipeId: null })
      .where(and(eq(M.organizationId, ctx.organizationId), eq(M.recipeId, recipeId)))
      .returning({ id: M.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe.photo_remove",
      entityType: "recipe",
      entityId: recipeId,
      after: { detached: rows.length },
    });
  });
}

/** Pose (ou remplace) la photo d'un produit acheté ; l'ancienne reste dans la médiathèque. */
export async function setItemPhoto(ctx: AccessContext, itemId: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "stock.manage")) assertPermission(ctx, "purchases.manage");
  if (!isUuid(itemId)) throw new MediaError("Produit introuvable.", { code: "introuvable" });
  const [it] = await dbx
    .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!it) throw new MediaError("Produit introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const res = await addMediaUnchecked(tx, ctx, { bytes, title: it.name, tags: ["produit"], source: "produit" });
    await tx
      .update(M)
      .set({ itemId: it.id, archivedAt: null, createdAt: new Date() })
      .where(and(eq(M.id, res.id), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.photo_set",
      entityType: "purchase_item",
      entityId: it.id,
      after: { mediaId: res.id },
    });
    return res.id;
  });
}

/** Retire la photo déposée : la photo trouvée automatiquement revient. */
export async function removeItemPhoto(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "stock.manage")) assertPermission(ctx, "purchases.manage");
  if (!isUuid(itemId)) throw new MediaError("Produit introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .update(M)
      .set({ itemId: null })
      .where(and(eq(M.organizationId, ctx.organizationId), eq(M.itemId, itemId)))
      .returning({ id: M.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.photo_remove",
      entityType: "purchase_item",
      entityId: itemId,
      after: { detached: rows.length },
    });
  });
}
