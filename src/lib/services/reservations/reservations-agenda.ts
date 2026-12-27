import { allFor } from "@/lib/db/concurrency";
import { and, eq, asc, gte, lte, inArray, isNull, sql } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  serviceOpensOn,
  timeInService,
  isActive,
  isCounted,
  slotOf,
  serviceSlots,
  addDays,
  parisInstant,
  toMinutes,
  tableFit,
} from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type ServiceRow, type ExceptionRow } from "@/lib/services/reservations/reservations-services";

/** Services ouverts un jour donné, avec la capacité du jour (exceptions appliquées). */
function servicesForDay(services: ServiceRow[], exceptions: ExceptionRow[], day: string) {
  const ex = exceptions.filter((e) => e.day === day);
  const dayClosed = ex.find((e) => e.closed && !e.serviceId);
  return services
    .filter((s) => serviceOpensOn(s, day))
    .map((s) => {
      const own = ex.filter((e) => e.serviceId === s.id);
      const closed = !!dayClosed || own.some((e) => e.closed);
      // Limite de l'équipe et places gardées pour un groupe le même jour : la plus petite compte (CA04-10).
      const limits = own.flatMap((e) => (!e.closed && e.serviceCapacity ? [e.serviceCapacity] : []));
      return {
        service: s,
        closed,
        closedNote: (dayClosed ?? own.find((e) => e.closed))?.note ?? null,
        serviceCapacity: limits.length ? Math.min(...limits) : s.serviceCapacity,
      };
    });
}

/**
 * Réservation rendue à l'équipe : le jeton du lien « gérer ma réservation » permet d'annuler sans compte, il n'est jamais
 * joint à une lecture (C13-027).
 */
export const sansLien = <T extends { manageToken: string }>(r: T): T => ({ ...r, manageToken: "" });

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
