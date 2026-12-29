/**
 * D'où viennent les réservations (v0.636, audit Marketing lot 3, mesure) : réservations par origine et clics sur les liens
 * « Réserver » suivis, sur une période. C'est une ESTIMATION : l'origine est celle du lien suivi ou celle saisie par
 * l'équipe ; un client qui voit Instagram puis appelle reste « téléphone », et une réservation prise sur TheFork,
 * OpenTable ou Zenchef n'est connue que par le clic (leur accès partenaire n'est pas vérifié).
 * Droit : `reservations.view` (sinon null). Établissement vérifié. Lecture seule.
 */
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";

const R = schema.reservations,
  CL = schema.bookingButtonClicks;

export interface Attribution {
  from: string;
  to: string;
  /** Réservations non annulées par origine (codes de `RESERVATION_SOURCE_CODES`). */
  bySource: Record<string, number>;
  total: number;
  /** Clics sur les liens « Réserver » suivis, par emplacement. */
  clicks: Record<string, number>;
}

/** Période [from, to[ en jours « AAAA-MM-JJ ». null sans le droit de voir les réservations. */
export async function bookingAttribution(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<Attribution | null> {
  if (!hasPermission(ctx, "reservations.view")) return null;
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [rows, clicks] = await Promise.all([
    dbx
      .select({ source: R.source, n: sql<number>`count(*)::int` })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, est.id),
          gte(R.day, from),
          lt(R.day, to),
          isNull(R.cancelledAt),
        ),
      )
      .groupBy(R.source),
    dbx
      .select({ placement: CL.placement, n: sql<number>`sum(${CL.clicks})::int` })
      .from(CL)
      .where(
        and(
          eq(CL.organizationId, ctx.organizationId),
          eq(CL.establishmentId, est.id),
          gte(CL.day, from),
          lt(CL.day, to),
        ),
      )
      .groupBy(CL.placement),
  ]);
  rows.sort((a, b) => b.n - a.n || a.source.localeCompare(b.source));
  const bySource = Object.fromEntries(rows.map((r) => [r.source, r.n]));
  return {
    from,
    to,
    bySource,
    total: rows.reduce((a, r) => a + r.n, 0),
    clicks: Object.fromEntries(clicks.map((c) => [c.placement, c.n])),
  };
}
