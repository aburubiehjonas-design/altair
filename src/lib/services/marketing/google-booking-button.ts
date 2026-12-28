/**
 * Marketing › Réservations Google (v0.447) : bouton « Réserver une table » de la fiche Google posé par ALTAIR.
 * Le lien posé est celui du bouton Google d'ALTAIR (/reserver/<jeton>/bouton/google) : chaque clic est compté, mène à la
 * page de réservation ALTAIR (ou au canal choisi) et la réservation arrive avec l'origine « google ».
 * Droits : lecture `marketing.view` + `reservations.view`, pose `marketing.manage` + `reservations.settings` ; établissement
 * vérifié ; organisation de démonstration refusée (aucun appel) ; chaque pose auditée.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { GoogleError, type GoogleFetcher } from "@/lib/google/business";
import {
  createBookingLink,
  deleteBookingLink,
  listBookingLinks,
  planBookingLink,
  updateBookingLink,
  type BookingLink,
} from "@/lib/google/place-actions";
import { writeAudit } from "@/lib/services/core/audit";
import {
  accessToken,
  establishmentConnection,
  isConnected,
  locationOf,
  noterApresGoogle,
  orgConnection,
  safeError,
} from "@/lib/services/marketing/google-connection";
import { resolveTarget, type BookingTarget } from "@/lib/reservations/channels";
import { choiceOf } from "@/lib/services/reservations/booking-channels";
import { isPublicBookingOpen } from "@/lib/services/reservations/online-booking";
import { requireEstablishment } from "@/lib/services/core/scope";

export const googleButtonUrl = (origin: string, token: string) =>
  `${origin.replace(/\/+$/, "")}/reserver/${token}/bouton/google`;

async function isDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

async function context(ctx: AccessContext, establishmentId: string, dbx: DB) {
  const [rs] = await dbx
    .select({ token: schema.reservationSettings.onlineToken })
    .from(schema.reservationSettings)
    .where(
      and(
        eq(schema.reservationSettings.establishmentId, establishmentId),
        eq(schema.reservationSettings.organizationId, ctx.organizationId),
      ),
    );
  const token = rs?.token ?? null;
  const pageOpen = token ? await isPublicBookingOpen(token, dbx) : false;
  const [bc] = await dbx
    .select()
    .from(schema.bookingChannels)
    .where(
      and(
        eq(schema.bookingChannels.establishmentId, establishmentId),
        eq(schema.bookingChannels.organizationId, ctx.organizationId),
      ),
    );
  const demo = await isDemo(ctx.organizationId, dbx);
  const org = demo ? null : await orgConnection(ctx.organizationId, dbx);
  const conn = isConnected(org) ? await establishmentConnection(ctx.organizationId, establishmentId, dbx) : null;
  return {
    token,
    pageOpen,
    knownName: bc?.googleLinkName ?? null,
    placedAt: bc?.googleLinkAt ?? null,
    leadsTo: resolveTarget(choiceOf(bc, pageOpen), "google")?.target ?? null,
    location: locationOf(conn),
    demo,
  };
}

export type GoogleButtonState =
  | { google: "non_relie"; pageOpen: boolean }
  | {
      google: "relie";
      pageOpen: boolean;
      ours: string | null;
      placed: boolean;
      /** Où le bouton mène vraiment aujourd'hui (canal choisi, page ouverte ou non) ; null = nulle part, page fermée. */
      leadsTo: BookingTarget | null;
      placedAt: Date | null;
      links: BookingLink[];
      error: string | null;
    };

/** État du bouton sur la fiche Google, relu chez Google. */
export async function getGoogleButton(
  ctx: AccessContext,
  establishmentId: string,
  origin: string,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now = new Date(),
): Promise<GoogleButtonState> {
  assertPermission(ctx, "marketing.view");
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await context(ctx, establishmentId, dbx);
  if (!c.location) return { google: "non_relie", pageOpen: c.pageOpen };
  const ours = c.token ? googleButtonUrl(origin, c.token) : null;
  try {
    const links = await listBookingLinks(await accessToken(ctx.organizationId, dbx, f, now), c.location, f);
    const placed = !!ours && links.some((l) => l.uri === ours && !l.disabled);
    return {
      google: "relie",
      pageOpen: c.pageOpen,
      ours,
      placed,
      leadsTo: c.leadsTo,
      placedAt: placed ? c.placedAt : null,
      links,
      error: null,
    };
  } catch (e) {
    return {
      google: "relie",
      pageOpen: c.pageOpen,
      ours,
      placed: false,
      leadsTo: c.leadsTo,
      placedAt: null,
      links: [],
      error: safeError(e),
    };
  }
}

/** Pose (ou remet) le lien ALTAIR sur la fiche Google, en lien « préféré ». */
export async function placeGoogleButton(
  ctx: AccessContext,
  establishmentId: string,
  origin: string,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now = new Date(),
) {
  assertPermission(ctx, "marketing.manage");
  assertPermission(ctx, "reservations.settings");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await context(ctx, establishmentId, dbx);
  if (c.demo) throw new GoogleError("Organisation de démonstration : rien n'est envoyé à Google.");
  if (!c.location) throw new GoogleError("Reliez d'abord la fiche Google de l'établissement (Réglages › Connexions).");
  if (!c.token || !c.pageOpen)
    throw new GoogleError("Ouvrez d'abord votre page de réservation en ligne (juste au-dessus).");
  const ours = googleButtonUrl(origin, c.token);
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const links = await listBookingLinks(token, c.location, f);
  const plan = planBookingLink(links, ours, c.knownName);
  if (plan.kind === "locked")
    throw new GoogleError(
      "Votre lien est désactivé sur Google et ne peut pas être modifié d'ici : réactivez-le dans votre fiche Google.",
    );
  const link =
    plan.kind === "ok"
      ? plan.link
      : plan.kind === "update"
        ? await updateBookingLink(token, plan.link.name, ours, f)
        : await createBookingLink(token, c.location, ours, f).catch(async (e: unknown) => {
            // Double appui : Google répond 409, le lien vient d'être créé par le premier.
            const twin =
              e instanceof GoogleError && e.status === 409
                ? (await listBookingLinks(token, c.location!, f)).find((l) => l.uri === ours && !l.disabled)
                : null;
            if (!twin) throw e;
            return twin;
          });
  // Déjà en place : « posé le… » garde sa vraie date, un nouvel appui ne la change pas (C21-128).
  const placedAt = plan.kind === "ok" && c.placedAt && c.knownName === link.name ? c.placedAt : now;
  await noterApresGoogle(dbx, async (tx) => {
    await tx
      .insert(schema.bookingChannels)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        googleTarget: "altair",
        googleLinkName: link.name,
        googleLinkAt: placedAt,
        updatedBy: ctx.userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.bookingChannels.establishmentId,
        set: { googleLinkName: link.name, googleLinkAt: placedAt, updatedBy: ctx.userId, updatedAt: now },
        where: eq(schema.bookingChannels.organizationId, ctx.organizationId),
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google.booking_button",
      entityType: "establishment",
      entityId: establishmentId,
      after: { action: plan.kind, link: link.name, uri: ours },
    });
  });
  return { action: plan.kind, link };
}

/**
 * Retire de la fiche Google le bouton posé par ALTAIR (appli MARKETING, tour 131). Seul le lien à l'adresse d'ALTAIR part :
 * ceux des plateformes et ceux que le restaurant a écrits lui-même ne sont jamais touchés. Possible aussi quand la page de
 * réservation est fermée, là où le bouton ne mène plus nulle part. Rend false si le bouton n'y était déjà plus.
 */
export async function removeGoogleButton(
  ctx: AccessContext,
  establishmentId: string,
  origin: string,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  now = new Date(),
): Promise<boolean> {
  assertPermission(ctx, "marketing.manage");
  assertPermission(ctx, "reservations.settings");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await context(ctx, establishmentId, dbx);
  if (c.demo) throw new GoogleError("Organisation de démonstration : rien n'est envoyé à Google.");
  if (!c.location) throw new GoogleError("Reliez d'abord la fiche Google de l'établissement (Réglages › Connexions).");
  const ours = c.token ? googleButtonUrl(origin, c.token) : null;
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const mine = (await listBookingLinks(token, c.location, f)).filter((l) => l.uri === ours);
  if (mine.some((l) => !l.editable))
    throw new GoogleError("Google ne permet pas de retirer ce lien d'ici : retirez-le dans votre fiche Google.");
  for (const l of mine) await deleteBookingLink(token, l.name, f);
  if (!mine.length && !c.knownName) return false;
  const B = schema.bookingChannels;
  await noterApresGoogle(dbx, async (tx) => {
    await tx
      .update(B)
      .set({ googleLinkName: null, googleLinkAt: null, updatedBy: ctx.userId, updatedAt: now })
      .where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google.booking_button_remove",
      entityType: "establishment",
      entityId: establishmentId,
      after: { links: mine.map((l) => l.name) },
    });
  });
  return mine.length > 0;
}
