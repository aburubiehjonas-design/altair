import { JOUR_TROP_LOIN, jourTropLoin } from "@/lib/format/date-lointaine";
import { and, eq, asc, sql, gt, gte, lte, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { addDays, serviceHoursProblem } from "@/lib/reservations/rules";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  hhmm,
  optInt,
  ReservationError,
  isUuid,
  isoDate,
  optText,
} from "@/lib/services/reservations/reservations-commun";

/* ───────── Services et exceptions ───────── */

export const serviceSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom du service obligatoire").max(40),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Choisissez au moins un jour d'ouverture."),
  firstTime: hhmm,
  lastTime: hhmm,
  slotMinutes: z.coerce
    .number()
    .int()
    .refine((v) => [15, 30, 60].includes(v), "Créneaux de 15, 30 ou 60 minutes"),
  slotCapacity: optInt(1, 2000, "Couverts par créneau : 1 à 2 000"),
  serviceCapacity: optInt(1, 5000, "Couverts par service : 1 à 5 000"),
  durationMinutes: z.coerce.number().int().min(15, "Durée : 15 min au moins").max(720, "Durée : 12 h au plus"),
  active: z.boolean().default(true),
});
export type ServiceInput = z.input<typeof serviceSchema>;

export async function listServices(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = schema.reservationServices;
  return dbx
    .select()
    .from(s)
    .where(and(eq(s.organizationId, ctx.organizationId), eq(s.establishmentId, establishmentId)))
    .orderBy(asc(s.sortOrder), asc(s.firstTime));
}

type Limite = { active: boolean; slotCapacity: number | null; serviceCapacity: number | null };
const sansLimite = (s: Limite) => s.active && s.slotCapacity === null && s.serviceCapacity === null;

/** Page publique ouverte : un service sans limite accepterait toutes les demandes venues de Google (même règle qu'à l'ouverture, MK-17). */
async function refuserSansLimite(tx: Pick<DB, "select">, d: Limite & { establishmentId: string; name: string }) {
  if (!sansLimite(d)) return;
  const [rs] = await tx
    .select({ open: schema.reservationSettings.onlineEnabled })
    .from(schema.reservationSettings)
    .where(eq(schema.reservationSettings.establishmentId, d.establishmentId));
  if (rs?.open)
    throw new ReservationError(
      `Indiquez le nombre de couverts possibles pour ${d.name} : votre page de réservation est ouverte, toutes les demandes seraient acceptées.`,
    );
}

/** `inchanges` : champs que la personne n'a pas touchés, laissés tels qu'un collègue vient de les enregistrer. */
export async function saveService(
  ctx: AccessContext,
  id: string | null,
  input: ServiceInput,
  dbx: DB = defaultDb,
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "reservations.settings");
  const saisie = serviceSchema.parse(input);
  await requireEstablishment(ctx, saisie.establishmentId, dbx);
  const valuesOf = (d: Omit<typeof saisie, "establishmentId">) => ({
    name: d.name,
    weekdays: [...new Set(d.weekdays)].sort(),
    firstTime: d.firstTime,
    lastTime: d.lastTime,
    slotMinutes: d.slotMinutes,
    slotCapacity: d.slotCapacity,
    serviceCapacity: d.serviceCapacity,
    durationMinutes: d.durationMinutes,
    active: d.active,
  });
  return dbx.transaction(async (tx) => {
    if (id) {
      if (!isUuid(id)) throw new ReservationError("Service introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select()
        .from(schema.reservationServices)
        .where(
          and(eq(schema.reservationServices.id, id), eq(schema.reservationServices.organizationId, ctx.organizationId)),
        )
        .for("update");
      if (!before || before.establishmentId !== saisie.establishmentId)
        throw new ReservationError("Service introuvable.", { code: "introuvable" });
      // Un service déjà sans limite sur une page ouverte (réglage ancien) reste modifiable.
      const garde = Object.fromEntries(Object.entries(valuesOf(before)).filter(([k]) => inchanges.has(k)));
      const d = { ...saisie, ...garde };
      const heures = serviceHoursProblem(d);
      if (heures && (d.firstTime !== before.firstTime || d.lastTime !== before.lastTime))
        throw new ReservationError(heures);
      if (!sansLimite(before)) await refuserSansLimite(tx, d);
      const [row] = await tx
        .update(schema.reservationServices)
        .set(valuesOf(d))
        .where(eq(schema.reservationServices.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation_service.update",
        entityType: "reservation_service",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const heures = serviceHoursProblem(saisie);
    if (heures) throw new ReservationError(heures);
    await refuserSansLimite(tx, saisie);
    // Ajout renvoyé après une coupure : un service en double doublerait les places proposées en ligne (C07-081).
    const deja = await dejaSaisi(tx, schema.reservationServices, `services-resa:${saisie.establishmentId}`, {
      ...valuesOf(saisie),
      organizationId: ctx.organizationId,
      establishmentId: saisie.establishmentId,
    });
    if (deja) return deja;
    const [{ n }] = (await tx
      .select({ n: sql<number>`coalesce(max(${schema.reservationServices.sortOrder}), -1)::int + 1` })
      .from(schema.reservationServices)
      .where(eq(schema.reservationServices.establishmentId, saisie.establishmentId))) as [{ n: number }];
    const [row] = await tx
      .insert(schema.reservationServices)
      .values({
        ...valuesOf(saisie),
        organizationId: ctx.organizationId,
        establishmentId: saisie.establishmentId,
        sortOrder: n,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reservation_service.create",
      entityType: "reservation_service",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

/** Services proposés au démarrage : midi et soir, tous les jours (à ajuster). */
/**
 * Services Midi et Soir tous les jours. `serviceCapacity` : couverts possibles par service, demandés à la création depuis
 * Marketing › Réservations (audit Marketing MK-17, v0.583) ; sans capacité, la page de réservation ne peut pas s'ouvrir.
 */
export async function createDefaultServices(
  ctx: AccessContext,
  establishmentId: string,
  opts: { serviceCapacity?: number | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  await dbx.transaction(async (t) => {
    const tx = t as unknown as DB;
    // Deux personnes, ou deux appuis : Midi et Soir n'existent qu'une fois, sinon la salle se remplit deux fois.
    await unSeulGeste(t, `services-resa:${establishmentId}`);
    if ((await listServices(ctx, establishmentId, tx)).length)
      throw new ReservationError("Des services existent déjà.");
    const all = [1, 2, 3, 4, 5, 6, 7];
    await saveService(
      ctx,
      null,
      {
        establishmentId,
        name: "Midi",
        weekdays: all,
        serviceCapacity: opts.serviceCapacity ?? null,
        firstTime: "12:00",
        lastTime: "14:00",
        slotMinutes: 30,
        durationMinutes: 90,
      },
      tx,
    );
    await saveService(
      ctx,
      null,
      {
        establishmentId,
        name: "Soir",
        weekdays: all,
        serviceCapacity: opts.serviceCapacity ?? null,
        firstTime: "19:00",
        lastTime: "22:00",
        slotMinutes: 30,
        durationMinutes: 120,
      },
      tx,
    );
  });
}

export const exceptionSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    day: isoDate,
    serviceId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Service invalide"),
    closed: z.boolean(),
    serviceCapacity: optInt(1, 5000, "Couverts : 1 à 5 000"),
    note: optText(200, "Motif de fermeture"),
  })
  .refine((v) => v.closed || (v.serviceId && v.serviceCapacity), {
    message: "Pour changer la capacité, choisissez le service et le nombre de couverts.",
  });

export async function addException(ctx: AccessContext, input: z.input<typeof exceptionSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.settings");
  const d = exceptionSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.serviceId) {
    const [s] = await dbx
      .select({ e: schema.reservationServices.establishmentId })
      .from(schema.reservationServices)
      .where(eq(schema.reservationServices.id, d.serviceId));
    if (s?.e !== d.establishmentId) throw new ReservationError("Service introuvable.", { code: "introuvable" });
  }
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.reservationExceptions)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        day: d.day,
        serviceId: d.serviceId,
        closed: d.closed,
        serviceCapacity: d.closed ? null : d.serviceCapacity,
        note: d.note,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reservation_exception.create",
      entityType: "reservation_exception",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

/** Durée la plus longue d'une fermeture saisie en une fois (congés). */
export const MAX_CLOSED_DAYS = 62;
/** Jours rouverts en une fois : plusieurs périodes à la suite peuvent ne faire qu'une ligne à l'écran. */
const MAX_REOPENED = 400;

/**
 * Ferme la réservation en ligne un jour ou une période, toute la journée ou un seul service. Un jour déjà fermé n'est pas
 * ajouté deux fois. Les réservations déjà prises restent : leur nombre est rendu, pour que l'équipe prévienne ces clients.
 */
export async function closeDays(
  ctx: AccessContext,
  input: { establishmentId: string; from: string; to?: string | null; serviceId?: string | null; note?: string | null },
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "reservations.settings");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const from = isoDate.parse(input.from),
    to = isoDate.parse(input.to || input.from);
  if (from < today) throw new ReservationError("Choisissez une date à venir.");
  if (to < from) throw new ReservationError("La fin de la période est avant son début.");
  if (jourTropLoin(from, new Date(`${today}T12:00:00Z`))) throw new ReservationError(JOUR_TROP_LOIN);
  if (to > addDays(from, MAX_CLOSED_DAYS - 1))
    throw new ReservationError(`Une période de ${MAX_CLOSED_DAYS} jours au plus.`);
  const serviceId = input.serviceId || null;
  const x = schema.reservationExceptions,
    r = schema.reservations;
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `fermetures-resa:${input.establishmentId}`);
    const already = new Set(
      (
        await tx
          .select({ day: x.day, serviceId: x.serviceId })
          .from(x)
          .where(
            and(
              eq(x.organizationId, ctx.organizationId),
              eq(x.establishmentId, input.establishmentId),
              eq(x.closed, true),
              gte(x.day, from),
              lte(x.day, to),
            ),
          )
      )
        .filter((e) => e.serviceId === null || e.serviceId === serviceId)
        .map((e) => e.day),
    );
    let closed = 0;
    for (let day = from; day <= to; day = addDays(day, 1)) {
      if (already.has(day)) continue;
      await addException(
        ctx,
        { establishmentId: input.establishmentId, day, serviceId, closed: true, note: input.note },
        tx as unknown as DB,
      );
      closed++;
    }
    const [b] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          eq(r.establishmentId, input.establishmentId),
          gte(r.day, from),
          lte(r.day, to),
          inArray(r.status, ["en_attente", "confirmee"]),
          gt(r.startsAt, now),
          serviceId ? eq(r.serviceId, serviceId) : undefined,
        ),
      );
    return { closed, booked: b?.n ?? 0 };
  });
}

/** Fermetures et capacités changées à venir, avec le nom du service (null : toute la journée). */
export async function upcomingExceptions(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const x = schema.reservationExceptions,
    s = schema.reservationServices;
  return dbx
    .select({
      id: x.id,
      day: x.day,
      closed: x.closed,
      capacity: x.serviceCapacity,
      note: x.note,
      service: s.name,
    })
    .from(x)
    .leftJoin(s, eq(s.id, x.serviceId))
    .where(and(eq(x.organizationId, ctx.organizationId), eq(x.establishmentId, establishmentId), gte(x.day, today)))
    .orderBy(asc(x.day), asc(s.sortOrder), asc(x.createdAt));
}

/** Rouvre des jours fermés (ou retire des capacités changées) d'un coup : tout ou rien. Un jour déjà rouvert par un collègue est passé, sauf s'il n'en reste aucun. */
export async function removeExceptions(ctx: AccessContext, ids: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.settings");
  if (!ids.length || ids.length > MAX_REOPENED || !ids.every(isUuid))
    throw new ReservationError("Fermeture introuvable.", { code: "introuvable" });
  const x = schema.reservationExceptions;
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(x)
      .where(and(inArray(x.id, ids), eq(x.organizationId, ctx.organizationId)))
      .orderBy(asc(x.day), asc(x.id))
      .for("update");
    if (!rows.length) throw new ReservationError("Fermeture introuvable.", { code: "introuvable" });
    for (const e of new Set(rows.map((r) => r.establishmentId)))
      await requireEstablishment(ctx, e, tx as unknown as DB);
    await tx.delete(x).where(
      inArray(
        x.id,
        rows.map((r) => r.id),
      ),
    );
    for (const row of rows)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation_exception.delete",
        entityType: "reservation_exception",
        entityId: row.id,
        before: row,
      });
    return rows;
  });
}

/* ───────── Lecture : jour, semaine, disponibilités ───────── */

export type ServiceRow = typeof schema.reservationServices.$inferSelect;
export type ExceptionRow = typeof schema.reservationExceptions.$inferSelect;
