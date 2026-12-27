/**
 * Jours fermés ailleurs mais encore réservables en ligne (C04-291). Des congés notés dans HACCP arrêtaient les tâches et les
 * publications, pas la page de réservation : des clients réservaient un restaurant fermé. Seule la fiche Google était comparée.
 */
import { and, asc, eq, gte, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/reservations/rules";
import { openFromSettings } from "@/lib/haccp/opening";
import { dayRanges } from "@/lib/reservations/closed-ranges";
import { closedButBookable, closedStatus } from "@/lib/seo/opening-ld";
import { hoursFromWeek } from "@/lib/seo/consistency";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { googleListingInfo } from "@/lib/services/marketing/seo";
import { ReservationError } from "@/lib/services/reservations/reservations-commun";
import { getOnlineSettings } from "@/lib/services/reservations/online-booking";
import { listServices, MAX_CLOSED_DAYS, upcomingExceptions } from "@/lib/services/reservations/reservations-services";

export type ClosedElsewhere = { from: string; to: string; google: boolean };

/** Fermetures connues sur l'horizon de la page en ligne, avec ce que la fiche Google reliée en dit. */
async function known(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const online = await getOnlineSettings(ctx, establishmentId, dbx);
  if (!online.enabled) return null;
  const [listing, days] = await Promise.all([
    googleListingInfo(ctx.organizationId, establishmentId, dbx),
    closedDays(ctx.organizationId, establishmentId, today, addDays(today, online.days - 1), dbx),
  ]);
  const onGoogle = new Set((listing?.specialDays ?? []).filter((d) => d.closed).map((d) => d.date));
  return { listing, days, onGoogle };
}

/** Périodes fermées sur la fiche Google ou dans HACCP où la page de réservation accepte encore des clients. */
export async function closedElsewhere(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<ClosedElsewhere[]> {
  assertPermission(ctx, "reservations.view");
  const k = await known(ctx, establishmentId, today, dbx);
  if (!k?.days.length) return [];
  const [services, exceptions] = await Promise.all([
    listServices(ctx, establishmentId, dbx),
    upcomingExceptions(ctx, establishmentId, today, dbx),
  ]);
  const open = closedButBookable(
    k.days.map((date) => ({ date, slots: [] })),
    services,
    exceptions,
  );
  return [true, false]
    .flatMap((google) =>
      dayRanges(
        open.filter((d) => k.onGoogle.has(d) === google),
        MAX_CLOSED_DAYS,
      ).map((r) => ({ ...r, google })),
    )
    .sort((a, b) => a.from.localeCompare(b.from));
}

/**
 * L'inverse (C04-292) : périodes fermées dans ALTAIR que la fiche Google annonce ouvertes comme d'habitude. Rien n'est dit
 * tant que les horaires et les jours exceptionnels de la fiche n'ont pas été lus.
 */
export async function openOnGoogle(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ from: string; to: string }[]> {
  assertPermission(ctx, "reservations.view");
  const k = await known(ctx, establishmentId, today, dbx);
  if (!k?.listing?.week || !k.listing.specialDays || closedStatus(k.listing.openStatus)) return [];
  const usual = new Set(hoursFromWeek(k.listing.week).map((h) => h.day));
  return dayRanges(
    k.days.filter((d) => !k.onGoogle.has(d) && usual.has(new Date(`${d}T12:00:00Z`).getUTCDay() || 7)),
    MAX_CLOSED_DAYS,
  );
}

/**
 * Jours de la semaine fermés d'habitude dans HACCP où un service prend encore des réservations en ligne (C04-293),
 * 1 = lundi. Vide si HACCP déduit ses jours du planning : rien n'a été décidé.
 */
export async function closedWeekdaysBookable(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<number[]> {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const H = schema.haccpDaySettings;
  const [online, services, [haccp]] = await Promise.all([
    getOnlineSettings(ctx, establishmentId, dbx),
    listServices(ctx, establishmentId, dbx),
    dbx
      .select({ closed: H.closedWeekdays })
      .from(H)
      .where(and(eq(H.organizationId, ctx.organizationId), eq(H.establishmentId, establishmentId))),
  ]);
  if (!online.enabled || !Array.isArray(haccp?.closed)) return [];
  // HACCP compte de 0 (lundi) à 6 (dimanche), les services de 1 à 7.
  return haccp.closed
    .map((d) => d + 1)
    .filter((d) => services.some((s) => s.active && s.weekdays.includes(d)))
    .sort((a, b) => a - b);
}

/** Congés et travaux notés, encore à venir : dit si un jour est fermé. Null quand il n'y en a pas. */
async function notedClosures(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const H = schema.haccpDaySettings;
  const [st] = await dbx
    .select({ closures: H.closures, openOn: H.openOn, openDays: H.openDays })
    .from(H)
    .where(and(eq(H.organizationId, ctx.organizationId), eq(H.establishmentId, establishmentId)));
  if (!st?.closures.some((c) => c.to >= today)) return null;
  return (day: string) => openFromSettings({ ...st, closed: null }, day) === false;
}

/** Parmi ces jours, ceux où des clients sont attendus alors que le restaurant est noté fermé (C04-315). */
export async function closedAmong(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  days: string[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const isShut = await notedClosures(ctx, establishmentId, today, dbx);
  return new Set(isShut ? days.filter((d) => d >= today && isShut(d)) : []);
}

/**
 * Réservation prise ou déplacée par l'équipe un jour de congés ou de travaux (C04-327) : seule la fermeture de la page en
 * ligne était contrôlée, et l'alerte n'arrivait qu'après, une fois le client confirmé.
 */
export async function refuseClosedDay(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  day: string,
  dbx: DB = defaultDb,
): Promise<void> {
  assertPermission(ctx, "reservations.view");
  if ((await closedAmong(ctx, establishmentId, today, [day], dbx)).size)
    throw new ReservationError(
      "Impossible : le restaurant est noté fermé ce jour-là. Cochez « Accepter quand même » pour forcer.",
    );
}

/**
 * Clients encore attendus un jour où le restaurant est noté fermé (congés, travaux) : prises avant la fermeture, ces tables
 * n'étaient plus rappelées à personne et le client trouvait porte close (C08-253). Une journée seulement fermée à la
 * réservation en ligne n'en fait pas partie : la salle peut être privatisée ou complète.
 */
export async function bookingsWhileClosed(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ count: number; firstDay: string | null }> {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const R = schema.reservations;
  const isShut = await notedClosures(ctx, establishmentId, today, dbx);
  if (!isShut) return { count: 0, firstDay: null };
  const rows = await dbx
    .select({ day: R.day })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        gte(R.day, today),
        inArray(R.status, ["en_attente", "confirmee"]),
        isNull(R.cancelledAt),
      ),
    )
    .orderBy(asc(R.day));
  const shut = rows.filter((r) => isShut(r.day));
  return { count: shut.length, firstDay: shut[0]?.day ?? null };
}
