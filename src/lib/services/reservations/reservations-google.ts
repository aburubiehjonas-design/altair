/**
 * Marketing › Réservations Google (v0.447) : réservations à venir jour par jour (couverts) et clients récupérés.
 * Lecture seule ; droits `reservations.view` (réservations) et `customers.view` (chiffres clients) ; établissement vérifié.
 */
import { and, asc, between, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";

export const UPCOMING_DAYS = 14;

/** Réservations non annulées des 14 prochains jours, regroupées par jour avec le total des couverts. */
export async function upcomingReservations(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const R = schema.reservations;
  const rows = await dbx
    .select({
      id: R.id,
      day: R.day,
      time: R.time,
      covers: R.covers,
      name: R.name,
      phone: R.phone,
      status: R.status,
      source: R.source,
      request: R.request,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        between(R.day, today, addDays(today, UPCOMING_DAYS - 1)),
        isNull(R.cancelledAt),
        sql`${R.status} not in ('annulee', 'no_show')`,
      ),
    )
    .orderBy(asc(R.day), asc(R.time))
    .limit(500);
  const days = new Map<string, { day: string; covers: number; rows: typeof rows }>();
  for (const r of rows) {
    const d = days.get(r.day) ?? { day: r.day, covers: 0, rows: [] };
    d.covers += r.covers;
    d.rows.push(r);
    days.set(r.day, d);
  }
  return {
    days: [...days.values()],
    fromGoogle: rows.filter((r) => r.source === "google").length,
    pending: rows.filter((r) => r.status === "en_attente").length,
  };
}

/** Clients venus réserver dans l'établissement et leurs accords (null si l'utilisateur ne voit pas les clients). */
export async function bookingClients(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "customers.view")) return null;
  await requireEstablishment(ctx, establishmentId, dbx);
  const C = schema.customers,
    R = schema.reservations;
  const [r] = await dbx
    .select({
      total: sql<number>`count(*)::int`,
      email: sql<number>`count(*) filter (where ${C.consentEmail} and coalesce(${C.email}, '') <> '')::int`,
      whatsapp: sql<number>`count(*) filter (where ${C.consentWhatsapp} and coalesce(${C.phone}, '') <> '')::int`,
      recent: sql<number>`count(*) filter (where ${C.createdAt} >= ${addDays(today, -29)}::date)::int`,
    })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        isNull(C.anonymizedAt),
        sql`exists (select 1 from ${R} where ${R.customerId} = ${C.id} and ${R.establishmentId} = ${establishmentId})`,
      ),
    );
  return { total: r?.total ?? 0, email: r?.email ?? 0, whatsapp: r?.whatsapp ?? 0, recent: r?.recent ?? 0 };
}
