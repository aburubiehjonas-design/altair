/**
 * Photos ajoutées à la galerie de la fiche Google (v0.916, audit 360° Google) : une photo part seulement quand une personne
 * appuie sur « Ajouter à ma fiche » et confirme. Jamais la photo de couverture ni le logo, jamais deux fois la même photo sur la
 * même fiche, jamais en démonstration ni pendant l'arrêt d'urgence. Une photo ajoutée par ALTAIR peut être retirée d'ici.
 */
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, lt, ne, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import {
  GoogleError,
  LISTING_PHOTO_MIN_BYTES,
  createListingPhoto,
  deleteListingPhoto,
  getListingPhoto,
  type GoogleFetcher,
} from "@/lib/google/business";
import {
  LISTING_PHOTO_GONE,
  LISTING_PHOTO_UNSURE,
  LISTING_RECHECK_DAYS,
  LISTING_RECHECK_MAX,
  LISTING_SENDING_MINUTES,
  isListingCategory,
  listingPhotoState,
} from "@/lib/google/listing-photos";
import { isGone, isReviewDeleted } from "@/lib/google/moderation";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { membersWith } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  noterApresGoogle,
  orgConnection,
  safeError,
} from "@/lib/services/marketing/google-connection";
import { photoImage } from "@/lib/services/marketing/google-posts-visuels";
import { reviewRecipients } from "@/lib/services/marketing/reputation-policy";
import { automationState } from "@/lib/services/steering/automation-state";

export class ListingPhotoError extends DomainError {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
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
      // Renvoyée : la relecture repart de ce nouvel envoi.
      set: { ...values, createdAt: now },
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
  await noterApresGoogle(
    dbx,
    async (tx) => {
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
    },
    ListingPhotoError,
  );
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
  await noterApresGoogle(
    dbx,
    async (tx) => {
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
    },
    ListingPhotoError,
  );
  if (error) throw new ListingPhotoError(error);
}

/**
 * Relit chez Google les photos envoyées (tour 101) : une photo refusée par le contrôle de Google, ou retirée à la main, restait
 * « Sur la fiche » pour toujours et ne pouvait plus être renvoyée. Lectures seulement chez Google. Appelée par le planificateur.
 */
export async function recheckListingPhotos(organizationId: string, now: Date, dbx: DB, f?: GoogleFetcher) {
  const out = { checked: 0, gone: 0 };
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const rows = await dbx
    .select({ row: L, title: M.title, archivedAt: M.archivedAt })
    .from(L)
    .innerJoin(M, eq(M.id, L.mediaId))
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.status, "envoyee"),
        isNotNull(L.googleName),
        lte(L.updatedAt, ago(1)),
        or(gt(L.createdAt, ago(LISTING_RECHECK_DAYS)), lte(L.updatedAt, ago(LISTING_RECHECK_DAYS))),
      ),
    )
    .orderBy(asc(L.updatedAt))
    .limit(LISTING_RECHECK_MAX);
  if (!rows.length || !isConnected(await orgConnection(organizationId, dbx))) return out;
  const locations = new Map<string, string | null>();
  const locationOfEst = async (id: string) => {
    if (!locations.has(id)) locations.set(id, await linkedLocation(organizationId, id, dbx));
    return locations.get(id);
  };
  const token = await accessToken(organizationId, dbx, f, now);
  const read = new Map<string, { p: (typeof rows)[number]["row"]; title: string; used: boolean; gone: boolean }[]>();
  for (const { row: p, title, archivedAt } of rows) {
    if (!read.has(p.establishmentId)) read.set(p.establishmentId, []);
    let gone = false;
    // Fiche changée depuis l'envoi : plus lisible avec ce choix, la photo repasse seulement en fin de file.
    if ((await locationOfEst(p.establishmentId)) === p.locationName) {
      out.checked++;
      try {
        await getListingPhoto(token, p.googleName!, f);
      } catch (e) {
        // Une fiche devenue illisible répond aussi 404 : la photo n'est dite retirée que si la fiche, elle, répond.
        gone = isGone(e) && (await isReviewDeleted(token, `${p.locationName}/reviews/0`, now, f));
        if (!gone) console.error("[google] relecture d'une photo", p.id, safeError(e));
      }
    }
    read.get(p.establishmentId)!.push({ p, title, used: !archivedAt, gone });
  }
  for (const [establishmentId, photos] of read)
    await dbx.transaction(async (tx) => {
      const toTell: { title: string; sentBy: string | null }[] = [];
      for (const { p, title, used, gone } of photos) {
        const [done] = await tx
          .update(L)
          .set({
            updatedAt: now,
            ...(gone ? { status: "echec", googleName: null, lastError: LISTING_PHOTO_GONE } : {}),
          })
          .where(and(eq(L.id, p.id), eq(L.status, "envoyee"), eq(L.googleName, p.googleName!)))
          .returning({ id: L.id });
        if (!done || !gone) continue;
        out.gone++;
        await writeAudit(tx, {
          organizationId,
          userId: null,
          action: "google_photo.gone",
          entityType: "media_asset",
          entityId: p.mediaId,
          after: { establishmentId, googleName: p.googleName },
        });
        // Envoyée depuis peu et toujours utilisée : c'est sans doute un refus de Google, à dire. Sinon l'écran suffit.
        if (used && p.createdAt > ago(LISTING_RECHECK_DAYS)) toTell.push({ title, sentBy: p.sentBy });
      }
      await tellPhotosGone(tx, organizationId, establishmentId, toTell);
    });
  return out;
}

/** Une seule alerte par restaurant et par relecture (C16-297) : dix photos refusées en faisaient sonner dix. */
async function tellPhotosGone(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  photos: readonly { title: string; sentBy: string | null }[],
) {
  if (!photos.length) return;
  const direction = await reviewRecipients(tx, organizationId, establishmentId, ["owner", "admin", "director"]);
  // La personne qui a ajouté la photo l'apprend aussi, même sans rôle de direction.
  const senders = (await membersWith(tx, organizationId, "reviews.view", establishmentId)).filter((u) =>
    photos.some((x) => x.sentBy === u),
  );
  const [first] = photos;
  const names = photos.slice(0, 3).map((x) => `« ${x.title} »`);
  const more = photos.length - names.length;
  await notify(tx, organizationId, [...new Set([...direction.map((x) => x.id), ...senders])], {
    kind: "avis_alerte",
    ...(photos.length === 1
      ? { title: "Photo absente de votre fiche Google", body: `« ${first!.title} » : ${LISTING_PHOTO_GONE}` }
      : {
          title: `${photos.length} photos absentes de votre fiche Google`,
          body: `${names.join(", ")}${more ? ` et ${pluriel(more, "autre")}` : ""} : retirées ou refusées par Google. Vous pouvez les renvoyer ou en choisir d'autres.`,
        }),
    href: "/reputation/photos",
    establishmentId,
  });
}
