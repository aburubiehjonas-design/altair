import { sql, and, eq, gte, lte, ne, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type ClockKind, KIOSK_OFFLINE_MAX_AGE_DAYS, OFFLINE_MAX_AGE_HOURS } from "@/lib/team/clock";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { kindSchema, ClockError, punchDay, loadPuncher } from "@/lib/services/team/clock-commun";
import { offlinePunchSignature } from "@/lib/services/team/clock-preuves";

const offlineSchema = z.object({
  establishmentId: z.string().uuid(),
  employeeId: z.string().uuid(),
  kind: kindSchema,
  at: z.string().datetime({ offset: true, message: "Heure incomplète : écrivez-la comme 14:30." }),
  /** « J'ai pris mon repas sur place », coché au départ : gardé hors ligne avec le pointage. */
  mealTaken: z.boolean().nullish(),
});

/** Retard possible d'un envoi resté en suspens, que l'appareil a entre-temps gardé hors ligne. */
const LATE_DELIVERY_MS = 5 * 60_000;

/**
 * Pointage gardé hors ligne puis envoyé : heure de l'appareil (bornée : pas dans le futur, pas plus ancien que
 * `maxAgeHours`), période ouverte, doublon ignoré (voir plus bas), enregistré « à valider ».
 */
export async function recordOfflineEvent(
  ctx: AccessContext,
  e: { id: string },
  establishmentId: string,
  kind: ClockKind,
  at: Date,
  now: Date,
  dbx: DB,
  sign: { data: Buffer; mime: string } | null,
  extra: Record<string, unknown>,
  mealTaken: boolean | null = null,
  maxAgeHours: number = OFFLINE_MAX_AGE_HOURS,
) {
  if (Number.isNaN(at.getTime())) throw new ClockError("Heure incomplète : écrivez-la comme 14:30.");
  if (at.getTime() > now.getTime() + 2 * 60_000)
    throw new ClockError("Heure du pointage dans le futur : vérifiez l'heure de l'appareil.");
  if (now.getTime() - at.getTime() > maxAgeHours * 3600_000)
    throw new ClockError("Ce pointage fait sans réseau est trop ancien. Donnez l'heure à votre responsable.");
  const day = await punchDay(ctx, establishmentId, e.id, at, kind, dbx);
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, day, (m) => new ClockError(m));
  return dbx.transaction(async (tx) => {
    // Même verrou par salarié qu'en ligne : deux envois simultanés de la file ne créent pas deux pointages.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clock:${e.id}`}))`);
    const near = await tx
      .select({ id: schema.clockEvents.id, kind: schema.clockEvents.kind, at: schema.clockEvents.at })
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.employeeId, e.id),
          gte(schema.clockEvents.at, new Date(at.getTime() - 2 * 60_000)),
          lte(schema.clockEvents.at, new Date(at.getTime() + LATE_DELIVERY_MS)),
          ne(schema.clockEvents.status, "annule"),
        ),
      )
      .orderBy(asc(schema.clockEvents.at));
    // RH-06 : le serveur a pu enregistrer sans répondre ; l'appareil renvoie alors le même pointage. Même salarié, même
    // type, à 2 minutes près = doublon. Wi-Fi sans internet (v0.876) : le premier envoi peut arriver plusieurs minutes
    // après le geste, à l'heure du serveur ; c'est le même geste si aucun autre pointage ne les sépare.
    const dup =
      near.find((x) => x.kind === kind && Math.abs(x.at.getTime() - at.getTime()) <= 2 * 60_000) ??
      near
        .filter((x) => x.at > at)
        .slice(0, 1)
        .find((x) => x.kind === kind);
    if (dup) return { id: dup.id, duplicate: true };
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        employeeId: e.id,
        kind,
        at,
        day,
        source: "hors_ligne",
        status: "a_valider",
        createdBy: ctx.userId,
        mealTaken: kind === "out" ? mealTaken : null,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.punch_offline",
      entityType: "clock_event",
      entityId: row!.id,
      after: { employeeId: e.id, kind, at: at.toISOString(), signature: !!sign, ...extra },
    });
    if (sign)
      await tx
        .insert(schema.clockEventSignatures)
        .values({ eventId: row!.id, organizationId: ctx.organizationId, ...sign });
    return { id: row!.id, duplicate: false };
  });
}

/**
 * Pointage fait pendant une coupure réseau : sans code PIN (rien n'est gardé sur l'appareil),
 * heure de l'appareil, enregistré « à valider » par un responsable.
 */
export async function punchOffline(
  ctx: AccessContext,
  input: z.input<typeof offlineSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertPermission(ctx, "clock.kiosk");
  const v = offlineSchema.parse(input);
  const { sign, abimee } = offlinePunchSignature(signature);
  const at = new Date(v.at);
  // Salarié prêté : le shift du jour du geste, pas du jour où la tablette retrouve le réseau.
  const e = await loadPuncher(ctx, v.employeeId, v.establishmentId, at, dbx);
  return recordOfflineEvent(
    ctx,
    e,
    v.establishmentId,
    v.kind as ClockKind,
    at,
    now,
    dbx,
    sign,
    abimee ? { signatureAbimee: true } : {},
    v.mealTaken ?? null,
    KIOSK_OFFLINE_MAX_AGE_DAYS * 24,
  );
}
