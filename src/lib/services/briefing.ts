/**
 * Briefing du service (MET-009, IA-001) : la fiche du briefing d'avant-service, générée sans IA depuis les données existantes
 * (réservations du jour, fiches clients, planning, cahier de liaison, incidents, plats épuisés). Lu à voix haute par le responsable
 * ou affiché sur la tablette ; chaque bloc n'apparaît que si le rôle y a droit (un bloc absent n'est pas un bloc vide).
 *
 * Plats épuisés (« 86 ») : déclarés par la cuisine ou la salle (logbook.use), diffusés en notification à l'équipe de service
 * du jour et aux responsables de salle, remis « disponible » de la même façon. Jamais supprimés : la trace du service reste.
 */
import { serviceDay } from "@/lib/team/clock";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as BriefingError } from "@/lib/haccp/errors";
import { isCounted } from "@/lib/reservations/rules";
import { dispatchNotification, membersWith } from "./notification-center";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { dayRoster } from "./service-day";
import { dayAgenda } from "./reservations";

export { BriefingError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
// Journée de service (bascule à 5 h, comme la pointeuse) : un plat épuisé à 23 h le reste après minuit, jusqu'à la fin du service.
const parisDay = (d: Date) => serviceDay(d);

export const outageSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  label: z.string().trim().min(2, "Nom du plat obligatoire").max(120),
  note: z.string().trim().max(300).optional().nullable().transform((v) => v || null),
});

/** Destinataires d'un « plat épuisé » : l'équipe au planning ce jour-là et les responsables de salle, sauf l'auteur. */
async function serviceRecipients(dbx: DB, ctx: AccessContext, establishmentId: string, day: string) {
  const roster = await dayRoster(ctx, establishmentId, day, dbx);
  const onDuty = roster.flatMap((r) => (r.userId && r.userId !== ctx.userId ? [r.userId] : []));
  const managers = await membersWith(dbx, ctx.organizationId, "reservations.manage", establishmentId, ctx.userId);
  return [...new Set([...onDuty, ...managers])];
}

export async function declareOutage(ctx: AccessContext, input: z.input<typeof outageSchema>, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "logbook.use");
  const d = outageSchema.parse(input);
  const est = await requireEstablishment(ctx, d.establishmentId, dbx);
  const day = parisDay(now);
  const o = schema.dishOutages;
  const [dup] = await dbx.select({ id: o.id }).from(o).where(and(eq(o.organizationId, ctx.organizationId), eq(o.establishmentId, d.establishmentId), eq(o.businessDay, day),
    isNull(o.restoredAt), sql`lower(${o.label}) = lower(${d.label})`));
  if (dup) throw new BriefingError("Ce plat est déjà signalé épuisé aujourd'hui.");
  const to = await serviceRecipients(dbx, ctx, d.establishmentId, day);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(o).values({ organizationId: ctx.organizationId, establishmentId: d.establishmentId, businessDay: day, label: d.label, note: d.note,
      declaredBy: ctx.userId, declaredAt: now }).returning({ id: o.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "dish_outage.declare", entityType: "dish_outage", entityId: row!.id, after: { ...d, day, notified: to.length } });
    if (to.length) await dispatchNotification(tx, ctx.organizationId, to, { category: "service", kind: "plat_epuise", title: `${est.name} : ${d.label} épuisé`,
      body: d.note ? `Ne plus le proposer. ${d.note}` : "Ne plus le proposer aux clients jusqu'à nouvel ordre.", href: `/service/briefing?e=${d.establishmentId}` });
    return { id: row!.id, notified: to.length };
  });
}

export async function restoreOutage(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "logbook.use");
  if (!isUuid(id)) throw new BriefingError("Plat introuvable.");
  const o = schema.dishOutages;
  const [r] = await dbx.select().from(o).where(and(eq(o.id, id), eq(o.organizationId, ctx.organizationId)));
  if (!r) throw new BriefingError("Plat introuvable.");
  const est = await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.restoredAt) throw new BriefingError("Ce plat est déjà de nouveau disponible.");
  const to = await serviceRecipients(dbx, ctx, r.establishmentId, r.businessDay);
  return dbx.transaction(async (tx) => {
    const [u] = await tx.update(o).set({ restoredAt: now, restoredBy: ctx.userId }).where(and(eq(o.id, id), eq(o.organizationId, ctx.organizationId), isNull(o.restoredAt))).returning({ id: o.id });
    if (!u) throw new BriefingError("Ce plat est déjà de nouveau disponible.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "dish_outage.restore", entityType: "dish_outage", entityId: id, before: { restoredAt: null }, after: { restoredAt: now } });
    if (to.length) await dispatchNotification(tx, ctx.organizationId, to, { category: "service", kind: "plat_disponible", title: `${est.name} : ${r.label} de nouveau disponible`,
      body: "Il peut de nouveau être proposé aux clients.", href: `/service/briefing?e=${r.establishmentId}` });
    return { notified: to.length };
  });
}

/** Plats épuisés d'un jour (encore épuisés d'abord). */
export async function listOutages(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const o = schema.dishOutages, by = alias(schema.users, "by");
  return dbx.select({ id: o.id, label: o.label, note: o.note, declaredAt: o.declaredAt, restoredAt: o.restoredAt, by: by.displayName }).from(o).innerJoin(by, eq(by.id, o.declaredBy))
    .where(and(eq(o.organizationId, ctx.organizationId), eq(o.establishmentId, establishmentId), eq(o.businessDay, day)))
    .orderBy(sql`${o.restoredAt} is not null`, asc(o.declaredAt));
}

/**
 * Fiche de briefing d'un jour. Réservations : avec reservations.view. Allergies et VIP des clients : avec customers.view, et
 * les allergies d'une fiche ancienne sans accord restent affichées (sécurité du repas), signalées « accord à recueillir » (REG-016).
 * Effectif : planning du jour. Liaison : avec logbook.use.
 */
export async function serviceBriefing(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const day = parisDay(now);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const roster = await dayRoster(ctx, establishmentId, day, dbx);
  const teams = [...new Set(roster.map((r) => r.team))].map((team) => ({ team, people: roster.filter((r) => r.team === team).sort((a, b) => a.startTime.localeCompare(b.startTime)) }));

  let reservations: null | {
    closed: boolean; totals: { count: number; covers: number; pending: number };
    services: { name: string; count: number; covers: number; closed: boolean }[];
    watch: { time: string; name: string; covers: number; vip: boolean; allergies: string | null; consentMissing: boolean; onlineAllergies: string | null; request: string | null; tables: string }[];
    /** Fiches clients non lues (pas de customers.view) : VIP et allergies des fiches masqués ; celles déclarées en ligne restent visibles. */
    customersHidden: boolean;
  } = null;
  if (can("reservations.view")) {
    const a = await dayAgenda(ctx, establishmentId, day, dbx);
    const counted = a.all.filter((r) => isCounted(r.status));
    const ids = [...new Set(counted.flatMap((r) => (r.customerId ? [r.customerId] : [])))];
    const c = schema.customers;
    const customers = can("customers.view") && ids.length
      ? await dbx.select({ id: c.id, vip: c.vip, allergies: c.allergies, consent: c.allergiesConsentAt, preferences: c.preferences }).from(c).where(and(eq(c.organizationId, ctx.organizationId), inArray(c.id, ids)))
      : [];
    const watch = counted.map((r) => {
      const cu = customers.find((x) => x.id === r.customerId);
      // Allergies déclarées en ligne avec l'accord du client (lot 9) : propres à la réservation, toujours montrées.
      return { time: r.time, name: r.name, covers: r.covers, vip: !!cu?.vip, allergies: cu?.allergies ?? null, consentMissing: !!cu?.allergies && !cu.consent,
        onlineAllergies: r.allergies ?? null, request: r.request, tables: r.tables.map((t) => t.label).join(", ") };
    }).filter((r) => r.vip || r.allergies || r.onlineAllergies || r.request || r.covers >= 8).sort((x, y) => x.time.localeCompare(y.time));
    reservations = {
      closed: !!a.closedDay, totals: a.totals,
      services: a.services.map((s) => ({ name: s.service.name, count: s.count, covers: s.covers, closed: s.closed })),
      watch, customersHidden: !can("customers.view") && ids.length > 0,
    };
  }

  let logbook: null | { id: string; body: string; important: boolean; createdAt: Date }[] = null;
  if (can("logbook.use")) {
    const l = schema.logbookEntries;
    logbook = await dbx.select({ id: l.id, body: l.body, important: l.important, createdAt: l.createdAt }).from(l)
      .where(and(eq(l.organizationId, ctx.organizationId), eq(l.establishmentId, establishmentId), sql`${l.createdAt} >= now() - interval '24 hours'`))
      .orderBy(sql`${l.important} desc`, sql`${l.createdAt} desc`).limit(10);
  }

  let openIncidents: number | null = null;
  if (can("maintenance.view")) {
    const i = schema.incidents;
    const [n] = await dbx.select({ n: sql<number>`count(*)::int` }).from(i).where(and(eq(i.organizationId, ctx.organizationId), eq(i.establishmentId, establishmentId), eq(i.status, "ouvert")));
    openIncidents = Number(n!.n);
  }

  const outages = await listOutages(ctx, establishmentId, day, dbx);
  return { day, establishment: { id: est.id, name: est.name }, teams, staffCount: new Set(roster.map((r) => r.employeeId)).size, reservations, logbook, openIncidents, outages };
}
export type ServiceBriefing = Awaited<ReturnType<typeof serviceBriefing>>;
