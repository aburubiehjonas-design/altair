import { allFor } from "@/lib/db/concurrency";
import { and, eq, isNull, asc, gte, lte, or, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { activeMailConfig } from "@/lib/services/core/mail";
import { manageLink } from "@/lib/reservations/self-cancel";
import {
  addDays,
  isActive,
  toMinutes,
  serviceOpensOn,
  timeInService,
  normalizePhone,
  statusLabel,
} from "@/lib/reservations/rules";
import { tableState, relocationTables, walkInEnd } from "@/lib/reservations/live";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isUuid, optText, ReservationError, isExclusion } from "@/lib/services/reservations/reservations-commun";
import { listServices, type ServiceRow } from "@/lib/services/reservations/reservations-services";
import {
  lockServiceDay,
  upsertCustomer,
  attachTables,
  loadReservation,
  CHANGEE,
  statutTenu,
} from "@/lib/services/reservations/reservations";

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
      // Réservation tenue avant ses tables, comme à l'arrivée et au départ : partie ou annulée entre-temps, ses tables restent
      // libres (C12-365).
      const tenue = await statutTenu(tx, id);
      if (!tenue || !isActive(tenue)) throw new ReservationError(CHANGEE);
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
