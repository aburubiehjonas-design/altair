/**
 * Photos ajoutées à la galerie de la fiche Google (v0.916, audit 360° Google) : une photo part seulement quand une personne
 * appuie sur « Ajouter à ma fiche » et confirme. Jamais la photo de couverture ni le logo, jamais deux fois la même photo sur la
 * même fiche, jamais en démonstration ni pendant l'arrêt d'urgence. Une photo ajoutée par ALTAIR peut être retirée d'ici.
 */
import { and, desc, eq, isNull, lt, ne, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import {
  GoogleError,
  LISTING_PHOTO_MIN_BYTES,
  createListingPhoto,
  deleteListingPhoto,
  type GoogleFetcher,
} from "@/lib/google/business";
import {
  LISTING_PHOTO_UNSURE,
  LISTING_SENDING_MINUTES,
  isListingCategory,
  listingPhotoState,
} from "@/lib/google/listing-photos";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  orgConnection,
  safeError,
} from "@/lib/services/marketing/google-connection";
import { photoImage } from "@/lib/services/marketing/google-posts-visuels";
import { automationState } from "@/lib/services/steering/automation-state";

export class ListingPhotoError extends DomainError {}
const L = schema.googleListingPhotos,
  M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);

/** Fiche reliée de l'établissement, ou null (compte non relié, fiche non choisie, démonstration). */
async function linkedLocation(organizationId: string, establishmentId: string, dbx: DB) {
  const [org] = await dbx
    .select({ demo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!org || org.demo || !isConnected(await orgConnection(organizationId, dbx))) return null;
  return locationOf(await establishmentConnection(organizationId, establishmentId, dbx));
}

/** Photos déjà envoyées sur la fiche suivie aujourd'hui ; `linked` faux : aucun bouton d'envoi à l'écran. */
export async function listingPhotos(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const location = await linkedLocation(ctx.organizationId, establishmentId, dbx);
  const rows = location
    ? await dbx
        .select({ row: L, title: M.title, archivedAt: M.archivedAt })
        .from(L)
        .innerJoin(M, eq(M.id, L.mediaId))
        .where(
          and(
            eq(L.organizationId, ctx.organizationId),
            eq(L.establishmentId, establishmentId),
            eq(L.locationName, location),
          ),
        )
        .orderBy(desc(L.updatedAt))
    : [];
  return {
    linked: !!location,
    /** Photos sorties de la photothèque mais toujours en ligne chez Google : à montrer, sinon plus rien ne permet de les retirer. */
    leftOnline: rows
      .filter((r) => r.archivedAt && r.row.status === "envoyee")
      .map((r) => ({
        id: r.row.mediaId,
        title: r.title,
        category: r.row.category,
        removable: !!r.row.googleName,
      })),
    byMedia: new Map(
      rows.map(({ row: r }) => [
        r.mediaId,
        {
          ...listingPhotoState(r, now),
          category: r.category,
          at: r.updatedAt,
          removable: r.status === "envoyee" && !!r.googleName,
        },
      ]),
    ),
  };
}

async function requireLinked(ctx: AccessContext, establishmentId: string, dbx: DB) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const location = await linkedLocation(ctx.organizationId, establishmentId, dbx);
  if (!location)
    throw new ListingPhotoError("Reliez d'abord la fiche Google de cet établissement (Réglages › Connexions).");
  if ((await automationState(ctx.organizationId, dbx)).paused)
    throw new ListingPhotoError("Arrêt d'urgence activé : rien ne part vers Google.");
  return location;
}

/** « Ajouter à ma fiche » : envoi public, demandé et confirmé par une personne. */
export async function sendPhotoToListing(
  ctx: AccessContext,
  input: { establishmentId: string; mediaId: string; category: string },
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  const location = await requireLinked(ctx, input.establishmentId, dbx);
  if (!isListingCategory(input.category)) throw new ListingPhotoError("Choisissez ce que montre la photo.");
  const introuvable = () => new ListingPhotoError("Photo introuvable.", { code: "introuvable" });
  if (!isUuid(input.mediaId)) throw introuvable();
  const [m] = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.id, input.mediaId),
        eq(M.organizationId, ctx.organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        or(isNull(M.establishmentId), eq(M.establishmentId, input.establishmentId)),
      ),
    );
  if (!m) throw introuvable();
  const image = await photoImage(ctx.organizationId, m.id, dbx);
  if (!image || image.data.length < LISTING_PHOTO_MIN_BYTES)
    throw new ListingPhotoError("Photo trop petite ou incomplète : Google demande 250 × 250 pixels et 10 Ko au moins.");

  // Réservation : un double appui, ou deux personnes en même temps, n'envoient la photo qu'une fois.
  const values = {
    category: input.category,
    status: "envoi",
    googleName: null,
    lastError: null,
    sentBy: ctx.userId,
    updatedAt: now,
  };
  const [row] = await dbx
    .insert(L)
    .values({
      organizationId: ctx.organizationId,
      establishmentId: input.establishmentId,
      mediaId: m.id,
      locationName: location,
      ...values,
    })
    .onConflictDoUpdate({
      target: [L.establishmentId, L.locationName, L.mediaId],
      set: values,
      setWhere: or(
        eq(L.status, "echec"),
        and(eq(L.status, "envoi"), lt(L.updatedAt, new Date(now.getTime() - LISTING_SENDING_MINUTES * 60_000))),
      ),
    })
    .returning({ id: L.id });
  if (!row) throw new ListingPhotoError("Cette photo est déjà sur votre fiche, ou en cours d'envoi.");

  let creating = false,
    googleName: string | null = null,
    error: string | null = null;
  try {
    const token = await accessToken(ctx.organizationId, dbx, f, now);
    googleName = await createListingPhoto(
      token,
      location,
      { bytes: image.data, mime: image.mime, category: input.category },
      f,
      () => (creating = true),
    );
  } catch (e) {
    // Coupure ou erreur interne de Google à la dernière étape : la photo est peut-être en ligne, ALTAIR le dit.
    const unsure = creating && !(e instanceof GoogleError && e.status !== null && e.status < 500);
    error = unsure ? LISTING_PHOTO_UNSURE : safeError(e);
  }
  await dbx.transaction(async (tx) => {
    await tx
      .update(L)
      .set({ status: error ? "echec" : "envoyee", googleName, lastError: error, updatedAt: now })
      .where(and(eq(L.id, row.id), eq(L.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_photo.send",
      entityType: "media_asset",
      entityId: m.id,
      after: { establishmentId: input.establishmentId, category: input.category, googleName, error },
    });
  });
  if (error) throw new ListingPhotoError(error);
}

/** Retire de la fiche une photo ajoutée par ALTAIR ; elle reste dans la photothèque. */
export async function removePhotoFromListing(
  ctx: AccessContext,
  input: { establishmentId: string; mediaId: string },
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  const location = await requireLinked(ctx, input.establishmentId, dbx);
  const [row] = isUuid(input.mediaId)
    ? await dbx
        .select()
        .from(L)
        .where(
          and(
            eq(L.organizationId, ctx.organizationId),
            eq(L.establishmentId, input.establishmentId),
            eq(L.locationName, location),
            eq(L.mediaId, input.mediaId),
            eq(L.status, "envoyee"),
          ),
        )
    : [];
  if (!row?.googleName)
    throw new ListingPhotoError("Cette photo n'a pas été ajoutée à la fiche par ALTAIR.", { code: "introuvable" });
  let error: string | null = null;
  try {
    await deleteListingPhoto(await accessToken(ctx.organizationId, dbx, f, now), row.googleName, f);
  } catch (e) {
    // Déjà retirée directement sur Google : le résultat voulu est atteint.
    if (!(e instanceof GoogleError && e.status === 404)) error = safeError(e);
  }
  await dbx.transaction(async (tx) => {
    if (!error) await tx.delete(L).where(and(eq(L.id, row.id), eq(L.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_photo.remove",
      entityType: "media_asset",
      entityId: row.mediaId,
      before: { googleName: row.googleName },
      after: { error },
    });
  });
  if (error) throw new ListingPhotoError(error);
}
