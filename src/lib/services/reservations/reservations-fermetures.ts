/**
 * Jours fermés ailleurs mais encore réservables en ligne (C04-291). Des congés notés dans HACCP arrêtaient les tâches et les
 * publications, pas la page de réservation : des clients réservaient un restaurant fermé. Seule la fiche Google était comparée.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/reservations/rules";
import { dayRanges } from "@/lib/reservations/closed-ranges";
import { closedButBookable, closedStatus } from "@/lib/seo/opening-ld";
import { hoursFromWeek } from "@/lib/seo/consistency";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { googleListingInfo } from "@/lib/services/marketing/seo";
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
