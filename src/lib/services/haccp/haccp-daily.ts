/**
 * Suivi HACCP jour par jour (v0.159) : pour chaque jour, ce qui est fait sur ce qui est attendu, module par module,
 * calculé à partir des enregistrements et du paramétrage (équipements, plan de nettoyage, listes de contrôle). Rien à saisir.
 * Le jour est la journée de service (5 h à 5 h, C01-001) : un nettoyage de fermeture à 0 h 30 compte pour la veille. Les
 * livraisons restent au jour civil, comme la date prévue de la commande.
 * Un jour sans personne au planning (alors que l'établissement en a un) est marqué fermé.
 */
import { parisDayBetween } from "@/lib/db/paris-day";
import { serviceDayBetween, serviceDayOf } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openOnDay } from "@/lib/services/haccp/haccp-corrective";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { requireEstablishment } from "@/lib/services/core/scope";
import { cleaningDueOn } from "@/lib/services/haccp/haccp-routines";

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayOf = (col: unknown) => sql`(${col} AT TIME ZONE 'Europe/Paris')::date`;

export type DailyModule = "temperatures" | "receptions" | "nettoyage" | "checklists" | "huiles" | "tracabilite";
/** expected null : pas d'objectif paramétré, seul le nombre fait est affiché. */
export type DailyCell = { done: number; expected: number | null };
export type DailyGrid = {
  days: { day: string; open: boolean; today: boolean }[];
  rows: { module: DailyModule; label: string; href: string; cells: DailyCell[] }[];
};

/** Statut d'une case : complet, partiel, rien fait, sans objectif, jour fermé ou à venir. */
export function dailyStatus(c: DailyCell, open: boolean): "complet" | "partiel" | "rien" | "info" | "ferme" {
  if (!open) return "ferme";
  if (c.expected === null || c.expected === 0) return "info";
  if (c.done >= c.expected) return "complet";
  return c.done > 0 ? "partiel" : "rien";
}

export async function haccpDailyGrid(
  ctx: AccessContext,
  establishmentId: string,
  opts: { days?: number; endDay?: string; now?: Date } = {},
  dbx: DB = defaultDb,
): Promise<DailyGrid> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const n = Math.min(Math.max(opts.days ?? 7, 1), 31);
  const today = serviceDay(opts.now ?? new Date());
  const end = opts.endDay && opts.endDay <= today ? opts.endDay : today;
  const days = Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));
  const from = days[0]!,
    to = days[n - 1]!;
  const org = ctx.organizationId;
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
  const byDay = <K extends string>(rows: { day: string; k?: K; n: number }[]) =>
    rows.reduce((m, r) => m.set(r.day, (m.get(r.day) ?? 0) + Number(r.n)), new Map<string, number>());

  const [equip, readings, tasks, cleaned, templates, runs, oils, labels, controls, deliveries] = await Promise.all([
    dbx
      .select({ id: E.id, perDay: E.readingsPerDay, created: sql<string>`${serviceDayOf(E.createdAt)}::text` })
      .from(E)
      .where(
        and(
          eq(E.organizationId, org),
          eq(E.establishmentId, establishmentId),
          eq(E.tempTracked, true),
          isNull(E.archivedAt),
        ),
      ),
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
      .select({ id: T.id, created: sql<string>`${serviceDayOf(T.createdAt)}::text` })
      .from(T)
      .innerJoin(Z, eq(Z.id, T.zoneId))
      .where(
        and(
          eq(T.organizationId, org),
          eq(Z.establishmentId, establishmentId),
          isNull(T.archivedAt),
          isNull(Z.archivedAt),
          sql`${T.frequency} IN ('jour', 'service')`,
        ),
      ),
    dbx
      .select({ day: sql<string>`${serviceDayOf(C.doneAt)}::text`, task: C.taskId })
      .from(C)
      .innerJoin(T, eq(T.id, C.taskId))
      .where(
        and(
          eq(C.organizationId, org),
          eq(C.establishmentId, establishmentId),
          isNull(C.cancelledAt),
          sql`${T.frequency} IN ('jour', 'service')`,
          serviceDayBetween(C.doneAt, from, to),
        ),
      )
      .groupBy(sql`1`, C.taskId),
    dbx
      .select({ id: CT.id, created: sql<string>`${serviceDayOf(CT.createdAt)}::text` })
      .from(CT)
      .where(and(eq(CT.organizationId, org), eq(CT.establishmentId, establishmentId), isNull(CT.archivedAt))),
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
      .select({ day: sql<string>`${dayOf(RC.receivedAt)}::text`, n: sql<number>`count(*)::int` })
      .from(RC)
      .where(
        and(
          eq(RC.organizationId, org),
          eq(RC.establishmentId, establishmentId),
          isNull(RC.cancelledAt),
          parisDayBetween(RC.receivedAt, from, to),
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
  const perDay = new Map(equip.map((e) => [e.id, e]));
  const readDone = new Map<string, number>();
  for (const r of readings) {
    const e = perDay.get(r.eq);
    if (!e || e.created > r.day) continue;
    readDone.set(r.day, (readDone.get(r.day) ?? 0) + Math.min(Number(r.n), e.perDay));
  }
  const count = (rows: { day: string }[]) =>
    rows.reduce((m, r) => m.set(r.day, (m.get(r.day) ?? 0) + 1), new Map<string, number>());
  const taskIds = new Set(tasks.map((t) => t.id)),
    tplIds = new Set(templates.map((t) => t.id));
  const cleanDone = count(cleaned.filter((c) => taskIds.has(c.task)));
  const runDone = count(runs.filter((r) => r.t && tplIds.has(r.t)));
  let cleanToday: DailyCell | null = null;
  const oilDone = byDay(oils),
    labelDone = byDay(labels),
    controlDone = byDay(controls),
    expectedDeliveries = byDay(deliveries);
  const [open, dueToday] = await Promise.all([
    Promise.all(days.map((d) => openOnDay(dbx, establishmentId, d))),
    // Aujourd'hui (H-07, audit v0.429) : le nettoyage compte les mêmes postes que la page Nettoyage et « Maintenant »,
    // y compris les postes de la semaine ou du mois qui tombent aujourd'hui. Les jours passés restent sur les postes quotidiens (K-145).
    days.includes(today) ? cleaningDueOn(ctx, establishmentId, today, dbx) : Promise.resolve(null),
  ]);
  if (dueToday) {
    const due = dueToday.filter((t) => t.due || t.doneOn > 0);
    cleanToday = { done: due.filter((t) => t.doneOn > 0).length, expected: due.length };
  }
  const exp = (list: { created: string; perDay?: number }[], d: string) =>
    list.filter((x) => x.created <= d).reduce((s, x) => s + (x.perDay ?? 1), 0);
  const q = `?e=${establishmentId}`;
  return {
    days: days.map((d, i) => ({ day: d, open: open[i]!, today: d === today })),
    rows: [
      {
        module: "temperatures",
        label: "Relevés de température",
        href: `/haccp/releves${q}`,
        cells: days.map((d) => ({ done: readDone.get(d) ?? 0, expected: exp(equip, d) })),
      },
      // Sans livraison attendue d'après les commandes, pas d'objectif : seul le nombre de contrôles faits est affiché.
      {
        module: "receptions",
        label: "Contrôles à réception",
        href: `/haccp/receptions/nouvelle${q}`,
        cells: days.map((d) => ({ done: controlDone.get(d) ?? 0, expected: expectedDeliveries.get(d) || null })),
      },
      {
        module: "nettoyage",
        label: "Nettoyage quotidien",
        href: `/haccp/nettoyage${q}`,
        cells: days.map((d) =>
          d === today && cleanToday ? cleanToday : { done: cleanDone.get(d) ?? 0, expected: exp(tasks, d) },
        ),
      },
      {
        module: "checklists",
        label: "Listes de contrôle",
        href: `/haccp/checklists${q}`,
        cells: days.map((d) => ({ done: runDone.get(d) ?? 0, expected: exp(templates, d) })),
      },
      {
        module: "huiles",
        label: "Contrôles d'huile",
        href: `/haccp/huiles${q}`,
        cells: days.map((d) => ({ done: oilDone.get(d) ?? 0, expected: null })),
      },
      {
        module: "tracabilite",
        label: "Étiquettes (traçabilité)",
        href: `/haccp/tracabilite${q}`,
        cells: days.map((d) => ({ done: labelDone.get(d) ?? 0, expected: null })),
      },
    ],
  };
}
