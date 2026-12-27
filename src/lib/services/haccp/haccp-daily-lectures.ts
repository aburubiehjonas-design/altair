/** Suivi HACCP jour par jour : lectures en base (relevés, nettoyages, listes, livraisons, réglages passés). Voir `haccp-daily.ts`. */
import { serviceDayBetween, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { SERVICE_SPLIT } from "@/lib/haccp/rules";
import { reglagesPasses } from "@/lib/services/haccp/reglages-passes";
import { eveningServiceDays } from "@/lib/services/haccp/evening-service";
import { and, eq, isNull, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { countsAsRound } from "@/lib/db/reading-rounds";

/** Tout ce qu'il faut pour la période, compté par jour de service. */
export async function lireSuivi(dbx: DB, org: string, establishmentId: string, from: string, to: string) {
  const E = schema.equipment,
    R = schema.temperatureReadings,
    T = schema.cleaningTasks,
    Z = schema.cleaningZones,
    C = schema.cleaningRecords;
  const CT = schema.checklistTemplates,
    CR = schema.checklistRuns,
    O = schema.oilChecks,
    L = schema.traceLabels,
    RC = schema.receptionControls,
    PO = schema.purchaseOrders;
  const [equip, readings, tasks, cleaned, evenings, templates, runs, oils, labels, controls, deliveries] =
    await Promise.all([
      dbx
        .select({
          id: E.id,
          perDay: E.readingsPerDay,
          tracked: E.tempTracked,
          archivedAt: E.archivedAt,
          created: sql<string>`${serviceDayOf(E.createdAt)}::text`,
        })
        .from(E)
        .where(and(eq(E.organizationId, org), eq(E.establishmentId, establishmentId))),
      // Relevés comptés par équipement et par jour, plafonnés au nombre attendu (un relevé de trop ne compense pas un oubli).
      dbx
        .select({ day: sql<string>`${serviceDayOf(R.readAt)}::text`, eq: R.equipmentId, n: sql<number>`count(*)::int` })
        .from(R)
        .where(
          and(
            eq(R.organizationId, org),
            eq(R.establishmentId, establishmentId),
            isNull(R.cancelledAt),
            serviceDayBetween(R.readAt, from, to),
            countsAsRound(R),
          ),
        )
        .groupBy(sql`1`, R.equipmentId),
      dbx
        .select({
          id: T.id,
          freq: T.frequency,
          zoneId: Z.id,
          archivedAt: T.archivedAt,
          zoneArchivedAt: Z.archivedAt,
          created: sql<string>`${serviceDayOf(T.createdAt)}::text`,
        })
        .from(T)
        .innerJoin(Z, eq(Z.id, T.zoneId))
        .where(and(eq(T.organizationId, org), eq(Z.establishmentId, establishmentId))),
      dbx
        .select({
          day: sql<string>`${serviceDayOf(C.doneAt)}::text`,
          task: C.taskId,
          evening: sql<boolean>`bool_or(${serviceTimeOf(C.doneAt)} >= ${SERVICE_SPLIT})`,
        })
        .from(C)
        .innerJoin(T, eq(T.id, C.taskId))
        .where(
          and(
            eq(C.organizationId, org),
            eq(C.establishmentId, establishmentId),
            isNull(C.cancelledAt),
            serviceDayBetween(C.doneAt, from, to),
          ),
        )
        .groupBy(sql`1`, C.taskId),
      eveningServiceDays(dbx, org, establishmentId, from, to),
      dbx
        .select({
          id: CT.id,
          archivedAt: CT.archivedAt,
          created: sql<string>`${serviceDayOf(CT.createdAt)}::text`,
        })
        .from(CT)
        .where(and(eq(CT.organizationId, org), eq(CT.establishmentId, establishmentId))),
      dbx
        .select({ day: sql<string>`${serviceDayOf(CR.doneAt)}::text`, t: CR.templateId })
        .from(CR)
        .where(
          and(
            eq(CR.organizationId, org),
            eq(CR.establishmentId, establishmentId),
            isNull(CR.cancelledAt),
            serviceDayBetween(CR.doneAt, from, to),
          ),
        )
        .groupBy(sql`1`, CR.templateId),
      dbx
        .select({ day: sql<string>`${serviceDayOf(O.checkedAt)}::text`, n: sql<number>`count(*)::int` })
        .from(O)
        .where(
          and(
            eq(O.organizationId, org),
            eq(O.establishmentId, establishmentId),
            isNull(O.cancelledAt),
            serviceDayBetween(O.checkedAt, from, to),
          ),
        )
        .groupBy(sql`1`),
      dbx
        .select({ day: sql<string>`${serviceDayOf(L.takenAt)}::text`, n: sql<number>`count(*)::int` })
        .from(L)
        .where(
          and(
            eq(L.organizationId, org),
            eq(L.establishmentId, establishmentId),
            isNull(L.cancelledAt),
            serviceDayBetween(L.takenAt, from, to),
          ),
        )
        .groupBy(sql`1`),
      dbx
        .select({ day: sql<string>`${serviceDayOf(RC.receivedAt)}::text`, n: sql<number>`count(*)::int` })
        .from(RC)
        .where(
          and(
            eq(RC.organizationId, org),
            eq(RC.establishmentId, establishmentId),
            isNull(RC.cancelledAt),
            serviceDayBetween(RC.receivedAt, from, to),
          ),
        )
        .groupBy(sql`1`),
      // Livraisons attendues (v0.263) : bons envoyés ou confirmés au jour prévu, bons reçus au jour de réception (module Achats).
      dbx
        .select({
          day: sql<string>`(CASE WHEN ${PO.status} = 'received' THEN ${PO.receivedDate} ELSE ${PO.expectedDate} END)::text`,
          n: sql<number>`count(*)::int`,
        })
        .from(PO)
        .where(
          and(
            eq(PO.organizationId, org),
            eq(PO.establishmentId, establishmentId),
            isNull(PO.cancelledAt),
            sql`${PO.status} IN ('sent', 'confirmed', 'received')`,
            sql`(CASE WHEN ${PO.status} = 'received' THEN ${PO.receivedDate} ELSE ${PO.expectedDate} END) BETWEEN ${from}::date AND ${to}::date`,
          ),
        )
        .groupBy(sql`1`),
    ]);
  // Un jour passé est jugé avec les réglages qui valaient ce jour-là, comme dans le dossier (C01-201).
  const [eqAt, taskAt, zoneAt, listAt] = await Promise.all([
    reglagesPasses(
      dbx,
      [org],
      "equipment",
      equip.map((e) => e.id),
      from,
    ),
    reglagesPasses(
      dbx,
      [org],
      "cleaning_task",
      tasks.map((t) => t.id),
      from,
    ),
    reglagesPasses(dbx, [org], "cleaning_zone", [...new Set(tasks.map((t) => t.zoneId))], from),
    reglagesPasses(
      dbx,
      [org],
      "checklist_template",
      templates.map((t) => t.id),
      from,
    ),
  ]);
  return {
    equip,
    readings,
    tasks,
    cleaned,
    evenings,
    templates,
    runs,
    oils,
    labels,
    controls,
    deliveries,
    eqAt,
    taskAt,
    zoneAt,
    listAt,
  };
}
export type LecturesSuivi = Awaited<ReturnType<typeof lireSuivi>>;
