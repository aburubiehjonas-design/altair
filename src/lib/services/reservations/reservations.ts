/**
 * Réservations (lot 6, étape 2).
 * - Services (Midi, Soir…) par jour de la semaine, créneaux, capacité par créneau et par service, exceptions du calendrier.
 * - Réservation : date, heure, couverts, client (fiche retrouvée par téléphone ou e-mail, sinon créée), provenance,
 *   demande du client, note interne, tables attribuées.
 * - Anti double réservation : une table n'est jamais occupée deux fois au même moment (contrainte d'exclusion en base).
 * - E-mails de confirmation, de modification et d'annulation par la boîte Gmail d'ALTAIR, seulement si demandé.
 */
import { pluriel } from "@/lib/format/pluriel";
import { allFor } from "@/lib/db/concurrency";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { contient } from "@/lib/db/contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { manageLink } from "@/lib/reservations/self-cancel";
import { reservationCancelledMail, reservationChangedMail, reservationConfirmedMail } from "@/lib/mail/messages";
import {
  RESERVATION_SOURCES,
  addDays,
  canTransition,
  tableFit,
  isActive,
  isCounted,
  normalizePhone,
  parisInstant,
  serviceOpensOn,
  serviceSlots,
  slotOf,
  statusLabel,
  timeInService,
  toMinutes,
  type ReservationSource,
  type ReservationStatus,
} from "@/lib/reservations/rules";
import { relocationTables, tableState, walkInEnd } from "@/lib/reservations/live";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { maskPersonalData, writeAudit } from "@/lib/services/core/audit";
import { offerFreedPlace } from "@/lib/services/reservations/waitlist-offer";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class ReservationError extends DomainError {}
/** Morceau de téléphone recherché : « 06 12 » → « 612 » (les numéros français sont enregistrés en +33…). */
function phoneFragment(term: string): string | null {
  if (!/^[\d\s.+()-]+$/.test(term)) return null;
  let d = term.replace(/\D/g, "");
  if (d.startsWith("0033")) d = d.slice(4);
  else if (d.startsWith("33") && d.length > 9) d = d.slice(2);
  else if (d.startsWith("0")) d = d.slice(1);
  return d.length >= 2 ? d : null;
}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure incomplète : écrivez-la comme 14:30.");
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optInt = (min: number, max: number, msg: string) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(min, msg).max(max, msg)])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));
const isExclusion = (e: unknown) =>
  ((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23P01";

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
    note: optText(200),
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

/**
 * Ferme la réservation en ligne un jour ou une période, toute la journée ou un seul service. Un jour déjà fermé n'est pas
 * ajouté deux fois. Les réservations déjà prises restent : leur nombre est rendu, pour que l'équipe prévienne ces clients.
 */
export async function closeDays(
  ctx: AccessContext,
  input: { establishmentId: string; from: string; to?: string | null; serviceId?: string | null; note?: string | null },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const from = isoDate.parse(input.from),
    to = isoDate.parse(input.to || input.from);
  if (from < today) throw new ReservationError("Choisissez une date à venir.");
  if (to < from) throw new ReservationError("La fin de la période est avant son début.");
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

/** Rouvre un jour fermé (ou retire une capacité changée). */
export async function removeException(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.settings");
  if (!isUuid(id)) throw new ReservationError("Fermeture introuvable.", { code: "introuvable" });
  const x = schema.reservationExceptions;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(x)
      .where(and(eq(x.id, id), eq(x.organizationId, ctx.organizationId)));
    if (!row) throw new ReservationError("Fermeture introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, row.establishmentId, tx as unknown as DB);
    await tx.delete(x).where(eq(x.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reservation_exception.delete",
      entityType: "reservation_exception",
      entityId: id,
      before: row,
    });
    return row;
  });
}

/* ───────── Lecture : jour, semaine, disponibilités ───────── */

type ServiceRow = typeof schema.reservationServices.$inferSelect;
type ExceptionRow = typeof schema.reservationExceptions.$inferSelect;

/** Services ouverts un jour donné, avec la capacité du jour (exceptions appliquées). */
function servicesForDay(services: ServiceRow[], exceptions: ExceptionRow[], day: string) {
  const ex = exceptions.filter((e) => e.day === day);
  const dayClosed = ex.find((e) => e.closed && !e.serviceId);
  return services
    .filter((s) => serviceOpensOn(s, day))
    .map((s) => {
      const own = ex.filter((e) => e.serviceId === s.id);
      const closed = !!dayClosed || own.some((e) => e.closed);
      const override = own.find((e) => !e.closed && e.serviceCapacity);
      return {
        service: s,
        closed,
        closedNote: (dayClosed ?? own.find((e) => e.closed))?.note ?? null,
        serviceCapacity: override?.serviceCapacity ?? s.serviceCapacity,
      };
    });
}

/**
 * Réservation rendue à l'équipe : le jeton du lien « gérer ma réservation » permet d'annuler sans compte, il n'est jamais
 * joint à une lecture (C13-027).
 */
const sansLien = <T extends { manageToken: string }>(r: T): T => ({ ...r, manageToken: "" });

async function loadDayData(ctx: AccessContext, establishmentId: string, from: string, to: string, dbx: DB) {
  const r = schema.reservations;
  const [services, exceptions, rows] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.reservationServices)
        .where(
          and(
            eq(schema.reservationServices.organizationId, ctx.organizationId),
            eq(schema.reservationServices.establishmentId, establishmentId),
          ),
        )
        .orderBy(asc(schema.reservationServices.sortOrder), asc(schema.reservationServices.firstTime)),
    () =>
      dbx
        .select()
        .from(schema.reservationExceptions)
        .where(
          and(
            eq(schema.reservationExceptions.establishmentId, establishmentId),
            gte(schema.reservationExceptions.day, from),
            lte(schema.reservationExceptions.day, to),
          ),
        ),
    () =>
      dbx
        .select()
        .from(r)
        .where(
          and(
            eq(r.organizationId, ctx.organizationId),
            eq(r.establishmentId, establishmentId),
            gte(r.day, from),
            lte(r.day, to),
          ),
        )
        .orderBy(asc(r.day), asc(r.startsAt), asc(r.name)),
  ]);
  return { services, exceptions, rows: rows.map(sansLien) };
}

/** Rattache une réservation à un service (celui enregistré, sinon celui dont l'heure tombe dans les horaires). */
const serviceOfRow = (row: { serviceId: string | null; time: string }, services: ServiceRow[]) =>
  (row.serviceId && services.find((s) => s.id === row.serviceId)) ||
  services.find((s) => timeInService(row.time, s)) ||
  null;

/** Agenda d'un jour : services (créneaux, couverts réservés, places restantes) et réservations avec leurs tables. */
export async function dayAgenda(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { services, exceptions, rows } = await loadDayData(ctx, establishmentId, day, day, dbx);
  const ids = rows.map((r) => r.id);
  const tables = ids.length
    ? await dbx
        .select({
          reservationId: schema.reservationTables.reservationId,
          tableId: schema.reservationTables.tableId,
          label: schema.floorItems.label,
          released: schema.reservationTables.releasedAt,
        })
        .from(schema.reservationTables)
        .innerJoin(schema.floorItems, eq(schema.floorItems.id, schema.reservationTables.tableId))
        .where(inArray(schema.reservationTables.reservationId, ids))
    : [];
  const withTables = rows.map((r) => ({
    ...r,
    tables: tables
      .filter((t) => t.reservationId === r.id && (!t.released || !isActive(r.status)))
      .map((t) => ({ id: t.tableId, label: t.label ?? "" })),
  }));
  const open = servicesForDay(services, exceptions, day);
  const blocks = open.map((o) => {
    const mine = withTables.filter((r) => serviceOfRow(r, services)?.id === o.service.id);
    const counted = mine.filter((r) => isCounted(r.status));
    const perSlot = new Map<string, number>();
    for (const r of mine.filter((x) => isActive(x.status) || x.status === "terminee")) {
      const k = slotOf(r.time, o.service);
      perSlot.set(k, (perSlot.get(k) ?? 0) + r.covers);
    }
    return {
      ...o,
      reservations: mine,
      covers: counted.reduce((a, r) => a + r.covers, 0),
      count: counted.length,
      slots: serviceSlots(o.service).map((t) => ({
        time: t,
        used: perSlot.get(t) ?? 0,
        capacity: o.service.slotCapacity,
      })),
    };
  });
  const outside = withTables.filter(
    (r) => !serviceOfRow(r, services) || !open.some((o) => o.service.id === serviceOfRow(r, services)?.id),
  );
  const counted = withTables.filter((r) => isCounted(r.status));
  return {
    day,
    services: blocks,
    outside,
    all: withTables,
    totals: {
      count: counted.length,
      covers: counted.reduce((a, r) => a + r.covers, 0),
      noShow: withTables.filter((r) => r.status === "no_show").length,
      pending: withTables.filter((r) => r.status === "en_attente").length,
    },
    closedDay: exceptions.find((e) => e.day === day && e.closed && !e.serviceId) ?? null,
    hasServices: services.length > 0,
  };
}

/** Semaine : pour chaque jour, réservations et couverts par service. */
export async function weekAgenda(ctx: AccessContext, establishmentId: string, monday: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const sunday = addDays(monday, 6);
  const { services, exceptions, rows } = await loadDayData(ctx, establishmentId, monday, sunday, dbx);
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    const mine = rows.filter((r) => r.day === day);
    const counted = mine.filter((r) => isCounted(r.status));
    return {
      day,
      count: counted.length,
      covers: counted.reduce((a, r) => a + r.covers, 0),
      pending: mine.filter((r) => r.status === "en_attente").length,
      services: servicesForDay(services, exceptions, day).map((o) => ({
        ...o,
        reservations: mine.filter((r) => serviceOfRow(r, services)?.id === o.service.id),
      })),
      outside: mine.filter((r) => !serviceOfRow(r, services)),
    };
  });
}

/** Disponibilités d'un jour pour un nombre de couverts : créneaux de chaque service avec les places restantes. */
export async function availability(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  covers: number,
  opts: { excludeReservationId?: string } = {},
  dbx: DB = defaultDb,
) {
  const a = await dayAgenda(ctx, establishmentId, day, dbx);
  // Tables du plan et leurs occupations autour du jour (service après minuit compris), pour signaler un créneau sans table.
  const t = schema.floorItems,
    rt = schema.reservationTables;
  const [plan, busyRows] = await allFor(dbx, [
    () =>
      dbx
        .select({ id: t.id, seats: t.seats })
        .from(t)
        .innerJoin(schema.floorRooms, eq(schema.floorRooms.id, t.roomId))
        .where(
          and(
            eq(t.organizationId, ctx.organizationId),
            eq(t.establishmentId, establishmentId),
            eq(t.kind, "table"),
            isNull(t.archivedAt),
            isNull(schema.floorRooms.archivedAt),
          ),
        ),
    () =>
      dbx
        .select({ tableId: rt.tableId, startsAt: rt.startsAt, endsAt: rt.endsAt, reservationId: rt.reservationId })
        .from(rt)
        .where(
          and(
            eq(rt.establishmentId, establishmentId),
            isNull(rt.releasedAt),
            sql`${rt.endsAt} > ${parisInstant(day, "00:00").toISOString()}::timestamptz`,
            sql`${rt.startsAt} < ${parisInstant(addDays(day, 2), "00:00").toISOString()}::timestamptz`,
          ),
        ),
  ]);
  const busy = busyRows.filter((b) => b.reservationId !== opts.excludeReservationId);
  return a.services.map((s) => {
    const others = s.reservations.filter(
      (r) => r.id !== opts.excludeReservationId && (isActive(r.status) || r.status === "terminee"),
    );
    const used = others.reduce((x, r) => x + r.covers, 0);
    const serviceLeft = s.serviceCapacity === null ? null : s.serviceCapacity - used;
    return {
      service: s.service,
      closed: s.closed,
      closedNote: s.closedNote,
      serviceCapacity: s.serviceCapacity,
      used,
      serviceLeft,
      slots: serviceSlots(s.service).map((t) => {
        const u = others.filter((r) => slotOf(r.time, s.service) === t).reduce((x, r) => x + r.covers, 0);
        const slotLeft = s.service.slotCapacity === null ? null : s.service.slotCapacity - u;
        const left =
          slotLeft === null ? serviceLeft : serviceLeft === null ? slotLeft : Math.min(slotLeft, serviceLeft);
        const nextDay =
          toMinutes(s.service.lastTime) < toMinutes(s.service.firstTime) &&
          toMinutes(t) < toMinutes(s.service.firstTime);
        const start = parisInstant(day, t, nextDay);
        const tables = tableFit(
          plan,
          busy,
          start,
          new Date(start.getTime() + s.service.durationMinutes * 60_000),
          covers,
        );
        return {
          time: t,
          used: u,
          capacity: s.service.slotCapacity,
          left,
          full: s.closed || (left !== null && left < covers),
          tables,
        };
      }),
    };
  });
}

/** Tables libres sur un créneau (tables de salles actives, non occupées par une autre réservation). */
export async function freeTables(
  ctx: AccessContext,
  establishmentId: string,
  startsAt: Date,
  endsAt: Date,
  excludeReservationId?: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.floorItems,
    rt = schema.reservationTables;
  const all = await dbx
    .select({
      id: t.id,
      label: t.label,
      seats: t.seats,
      shape: t.shape,
      room: schema.floorRooms.name,
      roomId: t.roomId,
    })
    .from(t)
    .innerJoin(schema.floorRooms, eq(schema.floorRooms.id, t.roomId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        eq(t.kind, "table"),
        isNull(t.archivedAt),
        isNull(schema.floorRooms.archivedAt),
      ),
    )
    .orderBy(asc(schema.floorRooms.sortOrder), sql`length(${t.label})`, asc(t.label));
  const busy = await dbx
    .select({ tableId: rt.tableId })
    .from(rt)
    .where(
      and(
        eq(rt.establishmentId, establishmentId),
        isNull(rt.releasedAt),
        sql`${rt.startsAt} < ${endsAt.toISOString()}::timestamptz`,
        sql`${rt.endsAt} > ${startsAt.toISOString()}::timestamptz`,
        excludeReservationId ? sql`${rt.reservationId} <> ${excludeReservationId}` : undefined,
      ),
    );
  const b = new Set(busy.map((x) => x.tableId));
  return all.map((x) => ({ ...x, free: !b.has(x.id) }));
}

/* ───────── Écriture ───────── */

export const reservationSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  day: isoDate,
  time: hhmm,
  covers: z.coerce.number().int().min(1, "Au moins 1 couvert").max(500, "500 couverts au plus"),
  serviceId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Service invalide"),
  name: z.string().trim().min(1, "Nom du client obligatoire").max(80),
  firstName: optText(60),
  phone: optText(30),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || z.string().email().safeParse(v).success,
      "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    ),
  source: z
    .enum(RESERVATION_SOURCES.map((s) => s.code) as [ReservationSource, ...ReservationSource[]])
    .default("telephone"),
  status: z.enum(["en_attente", "confirmee"]).default("confirmee"),
  request: optText(500),
  internalNote: optText(500),
  tableIds: z.array(z.string().refine(isUuid, "Table invalide")).max(12, "12 tables au plus").default([]),
  durationMinutes: z
    .union([
      z.literal(""),
      z.null(),
      z.coerce.number().int().min(15, "Durée : 15 min au moins").max(720, "Durée : 12 h au plus"),
    ])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v)),
  /** Accepter malgré une capacité dépassée ou un service fermé (décision de la personne qui réserve). */
  force: z.boolean().default(false),
  sendEmail: z.boolean().default(false),
  /**
   * Réservation faite par le client lui-même (page publique, bouton Google ou Instagram) : la fiche existante n'est reprise
   * que si chaque coordonnée tapée est déjà la sienne, et rien n'y est ajouté (audit Marketing MK-02, v0.581).
   */
  publicBooking: z.boolean().default(false),
  /** Référence chez la plateforme d'origine (import TheFork, OpenTable, Google) ; jamais saisie à la main. */
  externalRef: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type ReservationInput = z.input<typeof reservationSchema>;

/**
 * Retrouve la fiche client par téléphone ou e-mail (e-mail sans tenir compte des majuscules), sinon la crée ; complète les
 * coordonnées manquantes. `strict` (réservation publique) : la fiche n'est reprise que si le téléphone et l'e-mail tapés
 * sont tous les deux les siens, et elle n'est jamais complétée. Sinon une fiche séparée est créée, à fusionner par
 * l'équipe : un inconnu qui tape le téléphone d'un client ne peut ni y écrire son e-mail ni s'y rattacher (MK-02).
 */
async function upsertCustomer(
  tx: Tx,
  organizationId: string,
  c: { name: string; firstName: string | null; phone: string | null; email: string | null },
  strict = false,
) {
  const cu = schema.customers;
  if (!c.phone && !c.email) return null;
  const email = c.email?.trim().toLowerCase() || null;
  const candidates = await tx
    .select()
    .from(cu)
    .where(
      and(
        eq(cu.organizationId, organizationId),
        isNull(cu.anonymizedAt),
        or(c.phone ? eq(cu.phone, c.phone) : undefined, email ? sql`lower(${cu.email}) = ${email}` : undefined),
      ),
    )
    .orderBy(asc(cu.createdAt))
    .limit(strict ? 20 : 1);
  const found = strict
    ? candidates.find((f) => (!c.phone || f.phone === c.phone) && (!email || (f.email ?? "").toLowerCase() === email))
    : candidates[0];
  if (found && strict) return found.id;
  if (found) {
    const patch: Partial<typeof found> = {};
    if (!found.phone && c.phone) patch.phone = c.phone;
    if (!found.email && c.email) patch.email = c.email;
    if (!found.firstName && c.firstName) patch.firstName = c.firstName;
    if (Object.keys(patch).length)
      await tx
        .update(cu)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(cu.id, found.id));
    return found.id;
  }
  const [row] = await tx
    .insert(cu)
    .values({ organizationId, lastName: c.name, firstName: c.firstName, phone: c.phone, email: c.email })
    .returning({ id: cu.id });
  return row!.id;
}

/** Contrôle service, horaires et capacité ; renvoie le service retenu et l'instant de début. */
async function checkSlot(ctx: AccessContext, d: z.output<typeof reservationSchema>, excludeId: string | null, dbx: DB) {
  const avail = await availability(
    ctx,
    d.establishmentId,
    d.day,
    d.covers,
    { excludeReservationId: excludeId ?? undefined },
    dbx,
  );
  const services = avail.map((a) => a.service);
  const svc =
    (d.serviceId ? avail.find((a) => a.service.id === d.serviceId) : null) ??
    avail.find((a) => timeInService(d.time, a.service)) ??
    null;
  const problems: string[] = [];
  if (d.serviceId && !avail.some((a) => a.service.id === d.serviceId))
    problems.push("ce service n'ouvre pas ce jour-là");
  if (!svc && services.length) problems.push("l'heure est en dehors des services ouverts ce jour-là");
  if (svc?.closed)
    problems.push(`le service ${svc.service.name} est fermé ce jour-là${svc.closedNote ? ` (${svc.closedNote})` : ""}`);
  if (svc && !svc.closed) {
    const slot = svc.slots.find((s) => s.time === slotOf(d.time, svc.service));
    const left = slot?.left ?? svc.serviceLeft;
    if (left !== null && left !== undefined && left < d.covers)
      problems.push(`il reste ${pluriel(Math.max(left, 0), "place")} sur ce créneau`);
  }
  if (problems.length && !d.force)
    throw new ReservationError(`Impossible : ${problems.join(", ")}. Cochez « Accepter quand même » pour forcer.`);
  // Service après minuit : une heure avant la première heure du service tombe le lendemain.
  const nextDay =
    !!svc &&
    toMinutes(svc.service.lastTime) < toMinutes(svc.service.firstTime) &&
    toMinutes(d.time) < toMinutes(svc.service.firstTime);
  const startsAt = parisInstant(d.day, d.time, nextDay);
  const duration = d.durationMinutes ?? svc?.service.durationMinutes ?? 120;
  return {
    serviceId: svc?.service.id ?? null,
    startsAt,
    endsAt: new Date(startsAt.getTime() + duration * 60_000),
    forced: problems,
  };
}

/**
 * Sérialise les réservations d'un établissement pour une journée de service : le contrôle des capacités
 * (couverts par créneau et par service) et l'enregistrement se font sous ce verrou, dans la même transaction.
 * Sans lui, deux demandes simultanées voient toutes deux les places restantes et dépassent la capacité.
 */
async function lockServiceDay(tx: Tx, establishmentId: string, day: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`reservations:${establishmentId}:${day}`}))`);
}

async function attachTables(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  reservationId: string,
  tableIds: string[],
  startsAt: Date,
  endsAt: Date,
) {
  if (!tableIds.length) return [];
  const ids = [...new Set(tableIds)];
  const t = schema.floorItems;
  const rows = await tx
    .select({ id: t.id, label: t.label })
    .from(t)
    .innerJoin(schema.floorRooms, eq(schema.floorRooms.id, t.roomId))
    .where(
      and(
        inArray(t.id, ids),
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        eq(t.kind, "table"),
        isNull(t.archivedAt),
        isNull(schema.floorRooms.archivedAt),
      ),
    );
  if (rows.length !== ids.length)
    throw new ReservationError("Table introuvable dans le plan de salle.", { code: "introuvable" });
  // Message clair si une table est déjà prise (la contrainte d'exclusion reste la garantie finale).
  const busy = await tx
    .select({ label: t.label, name: schema.reservations.name, time: schema.reservations.time })
    .from(schema.reservationTables)
    .innerJoin(t, eq(t.id, schema.reservationTables.tableId))
    .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationTables.reservationId))
    .where(
      and(
        inArray(schema.reservationTables.tableId, ids),
        isNull(schema.reservationTables.releasedAt),
        sql`${schema.reservationTables.reservationId} <> ${reservationId}`,
        sql`${schema.reservationTables.startsAt} < ${endsAt.toISOString()}::timestamptz`,
        sql`${schema.reservationTables.endsAt} > ${startsAt.toISOString()}::timestamptz`,
      ),
    )
    .limit(1);
  if (busy.length)
    throw new ReservationError(
      `Table ${busy[0]!.label} déjà réservée sur ce créneau (${busy[0]!.name}, ${busy[0]!.time.replace(":", " h ")}).`,
    );
  await tx.insert(schema.reservationTables).values(
    ids.map((tableId) => ({
      organizationId: ctx.organizationId,
      establishmentId,
      reservationId,
      tableId,
      startsAt,
      endsAt,
    })),
  );
  return rows.map((r) => r.label ?? "");
}

async function mailContext(tx: Tx | DB, organizationId: string, establishmentId: string) {
  const cfg = await activeMailConfig(organizationId, tx);
  if (!cfg) return null;
  const [e] = await tx.select().from(schema.establishments).where(eq(schema.establishments.id, establishmentId));
  const address =
    [e?.addressLine, [e?.postalCode, e?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  return { cfg, restaurant: e?.name ?? "", address };
}

/** Crée une réservation. Renvoie la réservation et si un e-mail de confirmation a été mis en file. */
export async function createReservation(ctx: AccessContext, input: ReservationInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.manage");
  const d = reservationSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const phone = normalizePhone(d.phone);
  if (d.sendEmail && !d.email)
    throw new ReservationError("Indiquez l'e-mail du client pour lui envoyer la confirmation.");
  try {
    return await dbx.transaction(async (tx) => {
      // Places restantes relues sous verrou : deux demandes simultanées ne peuvent pas dépasser la capacité.
      await lockServiceDay(tx, d.establishmentId, d.day);
      const slot = await checkSlot(ctx, d, null, tx);
      const customerId = await upsertCustomer(
        tx,
        ctx.organizationId,
        { name: d.name, firstName: d.firstName, phone, email: d.email },
        d.publicBooking,
      );
      const name = d.firstName ? `${d.firstName} ${d.name}` : d.name;
      const [row] = await tx
        .insert(schema.reservations)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: d.establishmentId,
          serviceId: slot.serviceId,
          customerId,
          day: d.day,
          time: d.time,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          covers: d.covers,
          status: d.status,
          source: d.source,
          name,
          phone,
          email: d.email,
          request: d.request,
          internalNote: d.internalNote,
          externalRef: d.externalRef,
          createdBy: ctx.userId,
        })
        .returning();
      const labels = await attachTables(tx, ctx, d.establishmentId, row!.id, d.tableIds, slot.startsAt, slot.endsAt);
      let emailed = false;
      if (d.sendEmail && d.email) {
        const m = await mailContext(tx, ctx.organizationId, d.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_confirmation",
              to: d.email,
              ...reservationConfirmedMail({
                name,
                restaurant: m.restaurant,
                address: m.address,
                day: d.day,
                time: d.time,
                covers: d.covers,
                request: d.request,
                sender: m.cfg.senderName,
                manageLink: manageLink(row!.manageToken),
              }),
            },
            m.cfg,
          );
        if (emailed)
          await tx
            .update(schema.reservations)
            .set({ confirmationSentAt: new Date() })
            .where(eq(schema.reservations.id, row!.id));
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.create",
        entityType: "reservation",
        entityId: row!.id,
        after: { ...row, tables: labels, forced: slot.forced },
      });
      return { reservation: row!, tables: labels, emailed };
    });
  } catch (e) {
    if (isExclusion(e))
      throw new ReservationError("Une des tables vient d'être réservée sur ce créneau : choisissez-en une autre.");
    throw e;
  }
}

async function loadReservation(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new ReservationError("Réservation introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.reservations)
    .where(and(eq(schema.reservations.id, id), eq(schema.reservations.organizationId, ctx.organizationId)));
  if (!r) throw new ReservationError("Réservation introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}

export async function getReservation(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  const r = await loadReservation(ctx, id, dbx);
  const tables = await dbx
    .select({
      id: schema.floorItems.id,
      label: schema.floorItems.label,
      seats: schema.floorItems.seats,
      released: schema.reservationTables.releasedAt,
    })
    .from(schema.reservationTables)
    .innerJoin(schema.floorItems, eq(schema.floorItems.id, schema.reservationTables.tableId))
    .where(eq(schema.reservationTables.reservationId, r.id));
  const [by] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, r.createdBy));
  const history = await dbx
    .select({
      action: schema.auditLog.action,
      at: schema.auditLog.createdAt,
      who: schema.users.displayName,
      after: schema.auditLog.after,
    })
    .from(schema.auditLog)
    .leftJoin(schema.users, eq(schema.users.id, schema.auditLog.userId))
    .where(and(eq(schema.auditLog.entityType, "reservation"), eq(schema.auditLog.entityId, r.id)))
    .orderBy(desc(schema.auditLog.createdAt))
    .limit(30);
  const visits = r.customerId
    ? await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.reservations)
        .where(
          and(
            eq(schema.reservations.customerId, r.customerId),
            inArray(schema.reservations.status, ["arrivee", "terminee"]),
          ),
        )
    : [{ n: 0 }];
  const noShows = r.customerId
    ? await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.reservations)
        .where(and(eq(schema.reservations.customerId, r.customerId), eq(schema.reservations.status, "no_show")))
    : [{ n: 0 }];
  return {
    reservation: sansLien(r),
    tables: tables.filter((t) => !t.released || !isActive(r.status)),
    createdBy: by?.name ?? "",
    // Les lignes d'avant le masquage du journal portaient encore le jeton.
    history: history.map((h) => ({ ...h, after: maskPersonalData("reservation", h.after) })),
    visits: visits[0]!.n,
    noShows: noShows[0]!.n,
  };
}

const CHANGEE = "Cette réservation a changé entre-temps : rechargez la page.";

/** Statut actuel, la ligne étant tenue jusqu'à la fin de la transaction. */
async function statutTenu(tx: Tx, id: string) {
  const [r] = await tx
    .select({ status: schema.reservations.status })
    .from(schema.reservations)
    .where(eq(schema.reservations.id, id))
    .for("update");
  return (r?.status as ReservationStatus | undefined) ?? null;
}

/** Modifie date, heure, couverts, tables, coordonnées ou notes d'une réservation encore à venir ou en cours. */
export async function updateReservation(ctx: AccessContext, id: string, input: ReservationInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.manage");
  const d = reservationSchema.parse(input);
  const before = await loadReservation(ctx, id, dbx);
  if (before.establishmentId !== d.establishmentId)
    throw new ReservationError("Une réservation ne change pas d'établissement.");
  if (!isActive(before.status))
    throw new ReservationError(
      `Réservation ${statusLabel(before.status).toLowerCase()} : remettez-la en « Confirmée » pour la modifier.`,
    );
  const phone = normalizePhone(d.phone);
  try {
    return await dbx.transaction(async (tx) => {
      await lockServiceDay(tx, d.establishmentId, d.day);
      // Statut relu en tenant la ligne (C12-018) : annulée entre-temps, elle ne redevient pas confirmée.
      const tenue = await statutTenu(tx, id);
      if (!tenue || !isActive(tenue)) throw new ReservationError(CHANGEE);
      const slot = await checkSlot(ctx, d, id, tx);
      const name = d.firstName ? `${d.firstName} ${d.name}` : d.name;
      const customerId =
        before.customerId ??
        (await upsertCustomer(tx, ctx.organizationId, { name: d.name, firstName: d.firstName, phone, email: d.email }));
      const [row] = await tx
        .update(schema.reservations)
        .set({
          serviceId: slot.serviceId,
          customerId,
          day: d.day,
          time: d.time,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          covers: d.covers,
          source: d.source,
          name,
          phone,
          email: d.email,
          request: d.request,
          internalNote: d.internalNote,
          status: tenue === "arrivee" ? "arrivee" : d.status,
          updatedAt: new Date(),
        })
        // Condition sur l'étape lue : une annulation arrivée entre-temps (client, collègue) n'est jamais effacée.
        .where(and(eq(schema.reservations.id, id), eq(schema.reservations.status, before.status)))
        .returning();
      if (!row)
        throw new ReservationError("Cette réservation vient d'être modifiée : rechargez la page avant de réessayer.");
      await tx
        .delete(schema.reservationTables)
        .where(and(eq(schema.reservationTables.reservationId, id), isNull(schema.reservationTables.releasedAt)));
      const labels = await attachTables(tx, ctx, d.establishmentId, id, d.tableIds, slot.startsAt, slot.endsAt);
      let emailed = false;
      const changed = before.day !== d.day || before.time !== d.time || before.covers !== d.covers;
      if (d.sendEmail && d.email && changed) {
        const m = await mailContext(tx, ctx.organizationId, d.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_modification",
              to: d.email,
              ...reservationChangedMail({
                name,
                restaurant: m.restaurant,
                day: d.day,
                time: d.time,
                covers: d.covers,
                sender: m.cfg.senderName,
              }),
            },
            m.cfg,
          );
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.update",
        entityType: "reservation",
        entityId: id,
        before,
        after: { ...row, tables: labels, forced: slot.forced },
      });
      return { reservation: row!, tables: labels, emailed };
    });
  } catch (e) {
    if (isExclusion(e))
      throw new ReservationError("Une des tables vient d'être réservée sur ce créneau : choisissez-en une autre.");
    throw e;
  }
}

/**
 * Change le statut : arrivée (heure posée), partie (tables libérées), non venue, annulation (motif obligatoire, tables libérées),
 * remise en « Confirmée » (les tables sont reprises si elles sont encore libres).
 */
export async function setReservationStatus(
  ctx: AccessContext,
  id: string,
  status: ReservationStatus,
  /** `vu` : statut affiché au moment du geste. Le client a pu annuler depuis : « Confirmer » ne fait pas revenir sa réservation. */
  opts: { reason?: string | null; notify?: boolean; vu?: string } = {},
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const r = await loadReservation(ctx, id, dbx);
  if (r.status === status)
    return { reservation: r, emailed: false, waitlistOffered: null as string | null, overbooked: [] as string[] };
  if (opts.vu && opts.vu !== r.status)
    throw new ReservationError(
      `Cette réservation est maintenant « ${statusLabel(r.status)} » : rien n'est changé. Rechargez la page avant de répondre.`,
    );
  if (!canTransition(r.status, status))
    throw new ReservationError(`Passage impossible de « ${statusLabel(r.status)} » à « ${statusLabel(status)} ».`);
  const reason = opts.reason?.trim() || null;
  if (status === "annulee" && (!reason || reason.length < 3))
    throw new ReservationError("Indiquez le motif de l'annulation.");
  try {
    return await dbx.transaction(async (tx) => {
      // Double appui ou deux personnes au même moment (C12-018) : un seul e-mail, une seule place proposée à la liste d'attente.
      const tenue = await statutTenu(tx, id);
      if (tenue === status)
        return {
          reservation: await loadReservation(ctx, id, tx),
          emailed: false,
          waitlistOffered: null,
          overbooked: [],
        };
      if (tenue !== r.status) throw new ReservationError(CHANGEE);
      // Annulée par erreur, puis remise : sa place a pu être reprise entre-temps. La personne est avertie, elle décide.
      let overbooked: string[] = [];
      if (r.status === "annulee" && status === "confirmee") {
        await lockServiceDay(tx, r.establishmentId, r.day);
        const { establishmentId, day, time, covers, name } = r;
        const slot = { establishmentId, day, time, covers, name, force: true };
        overbooked = (await checkSlot(ctx, reservationSchema.parse(slot), id, tx)).forced;
      }
      const rt = schema.reservationTables;
      const patch: Partial<typeof schema.reservations.$inferInsert> = { status, updatedAt: now };
      if (status === "arrivee") {
        // Arrivée notée après coup (le lendemain) : l'heure réservée, pas celle de la saisie.
        patch.arrivedAt = r.arrivedAt ?? (now > r.endsAt ? r.startsAt : now);
        patch.finishedAt = null;
      }
      if (status === "terminee") patch.finishedAt = now;
      if (status === "annulee") {
        patch.cancelledAt = now;
        patch.cancelReason = reason!.slice(0, 300);
      }
      if (status === "confirmee" || status === "en_attente") {
        patch.cancelledAt = null;
        patch.cancelReason = null;
        patch.arrivedAt = null;
        patch.finishedAt = null;
      }
      if (!isActive(status)) {
        await tx
          .update(rt)
          .set({ releasedAt: now })
          .where(and(eq(rt.reservationId, id), isNull(rt.releasedAt)));
      } else if (!isActive(r.status)) {
        // Reprise des tables de la réservation (dernière attribution) si elles sont encore libres.
        const last = await tx.select().from(rt).where(eq(rt.reservationId, id)).orderBy(desc(rt.releasedAt));
        const stamp = last[0]?.releasedAt?.getTime();
        const ids = last.filter((x) => x.releasedAt?.getTime() === stamp).map((x) => x.tableId);
        await tx.delete(rt).where(eq(rt.reservationId, id));
        if (ids.length)
          await tx.insert(rt).values(
            ids.map((tableId) => ({
              organizationId: r.organizationId,
              establishmentId: r.establishmentId,
              reservationId: id,
              tableId,
              startsAt: r.startsAt,
              endsAt: r.endsAt,
            })),
          );
      }
      // Étape relue au moment d'écrire : deux personnes (ou le client) qui répondent en même temps n'envoient pas deux e-mails.
      const [row] = await tx
        .update(schema.reservations)
        .set(patch)
        .where(and(eq(schema.reservations.id, id), eq(schema.reservations.status, r.status)))
        .returning();
      if (!row) throw new ReservationError("Cette réservation vient d'être modifiée : rechargez la page.");
      let emailed = false;
      // Demande acceptée : le client a reçu « pas encore confirmée, nous revenons vers vous ». La réponse part ici (C04-038).
      // Annulation reprise : le client a pu recevoir l'e-mail d'annulation, il reçoit la confirmation à jour.
      const toConfirm = r.status === "annulee" || (r.status === "en_attente" && !r.confirmationSentAt);
      if (status === "confirmee" && toConfirm && opts.notify && r.email) {
        const m = await mailContext(tx, ctx.organizationId, r.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_confirmation",
              to: r.email,
              ...reservationConfirmedMail({
                name: r.name,
                restaurant: m.restaurant,
                address: m.address,
                day: r.day,
                time: r.time,
                covers: r.covers,
                request: r.request,
                sender: m.cfg.senderName,
                manageLink: manageLink(r.manageToken),
              }),
            },
            m.cfg,
          );
        if (emailed)
          await tx.update(schema.reservations).set({ confirmationSentAt: now }).where(eq(schema.reservations.id, id));
      }
      if (status === "annulee" && opts.notify && r.email) {
        const m = await mailContext(tx, ctx.organizationId, r.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_annulation",
              to: r.email,
              ...reservationCancelledMail({
                name: r.name,
                restaurant: m.restaurant,
                day: r.day,
                time: r.time,
                sender: m.cfg.senderName,
              }),
            },
            m.cfg,
          );
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: `reservation.status`,
        entityType: "reservation",
        entityId: id,
        before: { status: r.status },
        after: { status, reason },
      });
      // Place libérée : proposée tout de suite à la liste d'attente (v0.162), si une inscription convient.
      const offered =
        status === "annulee" &&
        isActive(r.status) &&
        r.day >= new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now)
          ? await offerFreedPlace(
              tx,
              ctx,
              {
                id,
                establishmentId: r.establishmentId,
                day: r.day,
                time: r.time,
                covers: r.covers,
                startsAt: r.startsAt,
              },
              now,
            )
          : null;
      return { reservation: row!, emailed, waitlistOffered: offered ? offered.name : null, overbooked };
    });
  } catch (e) {
    if (isExclusion(e))
      throw new ReservationError(
        "Ses tables ont été données à une autre réservation : remettez-la en « Confirmée » puis choisissez une table.",
      );
    throw e;
  }
}

/** Recherche par nom, téléphone ou e-mail (un an en arrière, un an en avant). */
export async function searchReservations(
  ctx: AccessContext,
  establishmentId: string,
  q: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const r = schema.reservations;
  const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const phone = phoneFragment(term);
  const rows = await dbx
    .select()
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        gte(r.day, addDays(today, -366)),
        lte(r.day, addDays(today, 366)),
        or(contient(r.name, like), contient(r.email, like), phone ? contient(r.phone, `%${phone}%`) : undefined),
      ),
    )
    .orderBy(desc(r.day), asc(r.time))
    .limit(50);
  return rows.map(sansLien);
}

/** Clients connus (pour la saisie rapide) : recherche par nom, téléphone ou e-mail. */
export async function findCustomers(ctx: AccessContext, q: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.manage");
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const c = schema.customers;
  const like = `%${term.replace(/[%_\\]/g, (x) => `\\${x}`)}%`;
  const phone = phoneFragment(term);
  return dbx
    .select({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phone,
      email: c.email,
      vip: c.vip,
      allergies: c.allergies,
      notes: c.notes,
      preferences: c.preferences,
    })
    .from(c)
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        isNull(c.anonymizedAt),
        or(
          contient(c.lastName, like),
          contient(c.firstName, like),
          contient(c.email, like),
          phone ? contient(c.phone, `%${phone}%`) : undefined,
        ),
      ),
    )
    .orderBy(asc(c.lastName))
    .limit(8);
}

/* ───────── Service en direct (étape 3) ───────── */

/**
 * Salle en direct : salles et éléments du plan, état de chaque table à l'instant `now`, réservations du jour sans table.
 * Les réservations prises en compte sont celles de la journée de service (jour de Paris) et de la veille encore en cours après minuit.
 */
export async function liveFloor(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const day = todayParisOf(now);
  const r = schema.reservations,
    rt = schema.reservationTables,
    fi = schema.floorItems,
    fr = schema.floorRooms;
  const [rooms, items, rows, links] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(fr)
        .where(
          and(
            eq(fr.organizationId, ctx.organizationId),
            eq(fr.establishmentId, establishmentId),
            isNull(fr.archivedAt),
          ),
        )
        .orderBy(asc(fr.sortOrder), asc(fr.createdAt)),
    () =>
      dbx
        .select()
        .from(fi)
        .innerJoin(fr, eq(fr.id, fi.roomId))
        .where(
          and(
            eq(fi.organizationId, ctx.organizationId),
            eq(fi.establishmentId, establishmentId),
            isNull(fi.archivedAt),
            isNull(fr.archivedAt),
          ),
        ),
    () =>
      dbx
        .select()
        .from(r)
        .where(
          and(
            eq(r.organizationId, ctx.organizationId),
            eq(r.establishmentId, establishmentId),
            gte(r.day, addDays(day, -1)),
            lte(r.day, day),
            or(
              eq(r.day, day),
              and(
                inArray(r.status, ["en_attente", "confirmee", "arrivee"]),
                sql`${r.endsAt} > ${now.toISOString()}::timestamptz`,
              ),
            ),
          ),
        )
        .orderBy(asc(r.startsAt)),
    () =>
      dbx
        .select({ reservationId: rt.reservationId, tableId: rt.tableId })
        .from(rt)
        .innerJoin(r, eq(r.id, rt.reservationId))
        .where(
          and(
            eq(rt.establishmentId, establishmentId),
            isNull(rt.releasedAt),
            gte(r.day, addDays(day, -1)),
            lte(r.day, day),
          ),
        ),
  ]);
  const byId = new Map(rows.map((x) => [x.id, x]));
  const tableLabels = new Map(
    items.filter((x) => x.floor_items.kind === "table").map((x) => [x.floor_items.id, x.floor_items.label ?? ""]),
  );
  const tablesOf = (id: string) =>
    links
      .filter((l) => l.reservationId === id)
      .map((l) => ({ id: l.tableId, label: tableLabels.get(l.tableId) ?? "" }));
  const view = (x: (typeof rows)[number]) => ({
    id: x.id,
    name: x.name,
    time: x.time,
    day: x.day,
    covers: x.covers,
    status: x.status,
    source: x.source,
    phone: x.phone,
    request: x.request,
    internalNote: x.internalNote,
    startsAt: x.startsAt,
    endsAt: x.endsAt,
    arrivedAt: x.arrivedAt,
    customerId: x.customerId,
    tables: tablesOf(x.id),
  });
  const tables = items
    .filter((x) => x.floor_items.kind === "table")
    .map((x) => {
      const bookings = links
        .filter((l) => l.tableId === x.floor_items.id)
        .map((l) => byId.get(l.reservationId))
        .filter((b): b is (typeof rows)[number] => !!b && isActive(b.status));
      const st = tableState(bookings, now);
      return {
        id: x.floor_items.id,
        roomId: x.floor_items.roomId,
        label: x.floor_items.label ?? "",
        seats: x.floor_items.seats ?? 0,
        state: st.state,
        freeUntil: st.freeUntil,
        current: st.current ? view(st.current) : null,
        next: st.next ? view(st.next) : null,
        clash: st.clash ? view(st.clash) : null,
        later: bookings.filter((b) => b.status !== "arrivee" && b.endsAt > now).map(view),
      };
    });
  const customerIds = [...new Set(rows.map((x) => x.customerId).filter((x): x is string => !!x))];
  const customers = customerIds.length
    ? await dbx
        .select({
          id: schema.customers.id,
          vip: schema.customers.vip,
          allergies: schema.customers.allergies,
          preferences: schema.customers.preferences,
        })
        .from(schema.customers)
        .where(and(eq(schema.customers.organizationId, ctx.organizationId), inArray(schema.customers.id, customerIds)))
    : [];
  const active = rows.filter((x) => isActive(x.status));
  const roomName = new Map(rooms.map((x) => [x.id, x.name]));
  // Une même réservation sur plusieurs tables occupées ne compte qu'une fois.
  const clashes = [...new Map(tables.filter((t) => t.clash).map((t) => [t.clash!.id, t])).values()].map((t) => ({
    table: { id: t.id, label: t.label, roomId: t.roomId },
    seated: t.current!,
    booking: t.clash!,
    options: relocationTables(
      tables.filter((o) => o.id !== t.id),
      t.clash!.covers,
      t.clash!.endsAt,
    ).map((o) => ({ id: o.id, label: o.label, seats: o.seats, room: roomName.get(o.roomId) ?? "" })),
  }));
  return {
    day,
    now,
    rooms,
    items: items.map((x) => x.floor_items),
    tables,
    clashes,
    unassigned: active.filter((x) => !links.some((l) => l.reservationId === x.id)).map(view),
    customers: Object.fromEntries(customers.map((c) => [c.id, c])),
    totals: {
      seated: active.filter((x) => x.status === "arrivee").reduce((a, x) => a + x.covers, 0),
      expected: active.filter((x) => x.status !== "arrivee" && x.day === day).reduce((a, x) => a + x.covers, 0),
      done: rows.filter((x) => x.status === "terminee" && x.day === day).reduce((a, x) => a + x.covers, 0),
    },
  };
}
function todayParisOf(now: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
const parisHHMM = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);

export const walkInSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  tableIds: z.array(z.string().refine(isUuid, "Table invalide")).min(1, "Choisissez une table.").max(12),
  covers: z.coerce.number().int().min(1, "Au moins 1 couvert").max(500),
  name: optText(80),
  phone: optText(30),
  durationMinutes: z.coerce.number().int().min(15).max(720).default(90),
  internalNote: optText(500),
});

/** Client sans réservation installé maintenant : réservation « Sur place », déjà « Arrivée ». */
export async function seatWalkIn(
  ctx: AccessContext,
  input: z.input<typeof walkInSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const d = walkInSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const start = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const today = todayParisOf(start),
    time = parisHHMM(start);
  const rt = schema.reservationTables;
  const [nextRow] = await dbx
    .select({ startsAt: rt.startsAt, label: schema.floorItems.label, time: schema.reservations.time })
    .from(rt)
    .innerJoin(schema.floorItems, eq(schema.floorItems.id, rt.tableId))
    .innerJoin(schema.reservations, eq(schema.reservations.id, rt.reservationId))
    .where(
      and(
        eq(rt.organizationId, ctx.organizationId),
        eq(rt.establishmentId, d.establishmentId),
        inArray(rt.tableId, d.tableIds),
        isNull(rt.releasedAt),
        sql`${rt.endsAt} > ${start.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(rt.startsAt))
    .limit(1);
  if (nextRow && nextRow.startsAt <= start)
    throw new ReservationError(
      `Table ${nextRow.label} déjà occupée ou attendue (${nextRow.time.replace(":", " h ")}).`,
    );
  const endsAt = walkInEnd(start, d.durationMinutes, nextRow?.startsAt ?? null);
  if (!endsAt)
    throw new ReservationError(
      `Table ${nextRow!.label} réservée à ${nextRow!.time.replace(":", " h ")} : moins de 20 minutes, choisissez une autre table.`,
    );
  const services = await listServices(ctx, d.establishmentId, dbx);
  // Service après minuit : à 00 h 30, le client entre dans le service ouvert la veille (même journée de service que createReservation).
  const afterMidnight = (s: ServiceRow) =>
    toMinutes(s.lastTime) < toMinutes(s.firstTime) && toMinutes(time) < toMinutes(s.firstTime);
  const yesterday = addDays(today, -1);
  const overnight =
    services.find((s) => afterMidnight(s) && serviceOpensOn(s, yesterday) && timeInService(time, s)) ?? null;
  const svc =
    overnight ?? services.find((s) => !afterMidnight(s) && serviceOpensOn(s, today) && timeInService(time, s)) ?? null;
  const day = overnight ? yesterday : today;
  const phone = normalizePhone(d.phone);
  try {
    return await dbx.transaction(async (tx) => {
      await lockServiceDay(tx, d.establishmentId, day);
      const name = d.name ?? "Client sans réservation";
      const customerId = phone
        ? await upsertCustomer(tx, ctx.organizationId, { name, firstName: null, phone, email: null })
        : null;
      const [row] = await tx
        .insert(schema.reservations)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: d.establishmentId,
          serviceId: svc?.id ?? null,
          customerId,
          day,
          time,
          startsAt: start,
          endsAt,
          covers: d.covers,
          status: "arrivee",
          arrivedAt: start,
          source: "sur_place",
          name,
          phone,
          internalNote: d.internalNote,
          createdBy: ctx.userId,
        })
        .returning();
      const labels = await attachTables(tx, ctx, d.establishmentId, row!.id, d.tableIds, start, endsAt);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.walk_in",
        entityType: "reservation",
        entityId: row!.id,
        after: { ...row, tables: labels },
      });
      return {
        reservation: row!,
        tables: labels,
        shortened: endsAt.getTime() - start.getTime() < d.durationMinutes * 60_000,
      };
    });
  } catch (e) {
    if (isExclusion(e)) throw new ReservationError("Cette table vient d'être prise : choisissez-en une autre.");
    throw e;
  }
}

/** Place (ou déplace) une réservation active sur d'autres tables, sans toucher à l'heure ni aux couverts. */
export async function assignTables(
  ctx: AccessContext,
  id: string,
  tableIds: string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const ids = z
    .array(z.string().refine(isUuid, "Table invalide"))
    .min(1, "Choisissez une table.")
    .max(12)
    .parse(tableIds);
  const r = await loadReservation(ctx, id, dbx);
  if (!isActive(r.status))
    throw new ReservationError(`Réservation ${statusLabel(r.status).toLowerCase()} : impossible de changer de table.`);
  // Client installé : la table n'est prise qu'à partir de maintenant (l'ancienne est libérée).
  const startsAt =
    r.status === "arrivee" && r.startsAt < now ? new Date(Math.floor(now.getTime() / 60_000) * 60_000) : r.startsAt;
  const endsAt = r.endsAt > startsAt ? r.endsAt : new Date(startsAt.getTime() + 30 * 60_000);
  try {
    return await dbx.transaction(async (tx) => {
      const rt = schema.reservationTables;
      const before = await tx
        .select({ label: schema.floorItems.label })
        .from(rt)
        .innerJoin(schema.floorItems, eq(schema.floorItems.id, rt.tableId))
        .where(and(eq(rt.reservationId, id), isNull(rt.releasedAt)));
      await tx.delete(rt).where(and(eq(rt.reservationId, id), isNull(rt.releasedAt)));
      const labels = await attachTables(tx, ctx, r.establishmentId, id, ids, startsAt, endsAt);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.tables",
        entityType: "reservation",
        entityId: id,
        before: { tables: before.map((b) => b.label) },
        after: { tables: labels },
      });
      return { reservation: r, tables: labels };
    });
  } catch (e) {
    if (isExclusion(e)) throw new ReservationError("Cette table vient d'être prise : choisissez-en une autre.");
    throw e;
  }
}

export async function getReminderSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select()
    .from(schema.reservationSettings)
    .where(
      and(
        eq(schema.reservationSettings.establishmentId, establishmentId),
        eq(schema.reservationSettings.organizationId, ctx.organizationId),
      ),
    );
  return {
    reminderEmail: row?.reminderEmail ?? false,
    reminderHour: row?.reminderHour ?? 10,
    mailReady: !!(await activeMailConfig(ctx.organizationId, dbx)),
    selfCancelEnabled: row?.selfCancelEnabled ?? true,
    selfCancelMinutes: row?.selfCancelMinutes ?? 120,
    linkReady: !!manageLink("0".repeat(64)),
  };
}

/** Délais d'annulation en ligne proposés (minutes avant l'heure de la réservation). */
export const SELF_CANCEL_CHOICES = [0, 60, 120, 180, 360, 720, 1440, 2880] as const;
export const selfCancelSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  selfCancelEnabled: z.boolean(),
  selfCancelMinutes: z.coerce
    .number()
    .int()
    .refine((v) => (SELF_CANCEL_CHOICES as readonly number[]).includes(v), "Délai invalide"),
});

/** Annulation par le client depuis le lien de ses e-mails (v0.171) : activée et délai minimal avant l'heure. */
export async function saveSelfCancelSettings(
  ctx: AccessContext,
  input: z.input<typeof selfCancelSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  const d = selfCancelSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const t = schema.reservationSettings;
    const [row] = await tx
      .insert(t)
      .values({
        establishmentId: d.establishmentId,
        organizationId: ctx.organizationId,
        selfCancelEnabled: d.selfCancelEnabled,
        selfCancelMinutes: d.selfCancelMinutes,
      })
      .onConflictDoUpdate({
        target: t.establishmentId,
        set: { selfCancelEnabled: d.selfCancelEnabled, selfCancelMinutes: d.selfCancelMinutes, updatedAt: new Date() },
        where: eq(t.organizationId, ctx.organizationId),
      })
      .returning();
    if (!row) throw new ReservationError("Établissement introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reservation.self_cancel_settings",
      entityType: "establishment",
      entityId: d.establishmentId,
      after: { enabled: d.selfCancelEnabled, minutes: d.selfCancelMinutes },
    });
    return row;
  });
}
