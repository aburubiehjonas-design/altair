/**
 * Suivi HACCP jour par jour (v0.159) : pour chaque jour, ce qui est fait sur ce qui est attendu, module par module,
 * calculé à partir des enregistrements et du paramétrage (équipements, plan de nettoyage, listes de contrôle). Rien à saisir.
 * Le jour est la journée de service (4 h à 4 h, C01-001) : un nettoyage de fermeture à 0 h 30 compte pour la veille.
 * Livraisons : le contrôle suit la même journée ; le bon de commande garde sa date prévue.
 * Un jour passé suit la règle du dossier (`registerCompleteness`) : un équipement ou un poste compte du lendemain de sa création
 * jusqu'à la veille de son retrait, et « après chaque service » attend aussi le passage du soir (C01-111, C01-112).
 * Un jour sans personne au planning (alors que l'établissement en a un) est marqué fermé.
 */
import { serviceDayBetween, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { SERVICE_SPLIT } from "@/lib/haccp/rules";
import { enService, reglagesPasses, relevesAttendus, rythmeQuotidien } from "@/lib/services/haccp/reglages-passes";
import { eveningServiceDays } from "@/lib/services/haccp/evening-service";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openDaysOf } from "@/lib/services/haccp/haccp-corrective";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { requireEstablishment } from "@/lib/services/core/scope";
import { cleaningDueOn } from "@/lib/services/haccp/haccp-nettoyage-releves";

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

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
  const now = opts.now ?? new Date();
  const today = serviceDay(now);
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
  /** Rythme d'un poste un jour donné : « service », « jour », ou rien de quotidien. */
  const rythme = (t: (typeof tasks)[number], d: string) => {
    const task = { archivedAt: t.archivedAt, frequency: t.freq },
      zone = { archivedAt: t.zoneArchivedAt };
    return d === today
      ? rythmeQuotidien([task], [zone], d)
      : rythmeQuotidien(taskAt(t.id, d, task), zoneAt(t.zoneId, d, zone), d);
  };
  /** `perDay` : ce qui est attendu ce jour-là, zéro si l'équipement ou le poste n'était pas suivi. */
  type Item = { id: string; created: string; daily: boolean; perDay: (d: string) => number };
  const equipItems: Item[] = equip.map((e) => {
    const actuel = { archivedAt: e.archivedAt, readingsPerDay: e.perDay, tempTracked: e.tracked };
    return {
      id: e.id,
      created: e.created,
      daily: e.tracked,
      perDay: (d) => relevesAttendus(d === today ? [actuel] : eqAt(e.id, d, actuel), d),
    };
  });
  const taskItems: Item[] = tasks.map((t) => ({
    id: t.id,
    created: t.created,
    daily: t.freq === "jour" || t.freq === "service",
    perDay: (d) => (rythme(t, d) ? 1 : 0),
  }));
  const listItems: Item[] = templates.map((t) => {
    const actuel = { archivedAt: t.archivedAt };
    return {
      id: t.id,
      created: t.created,
      daily: true,
      perDay: (d) => ((d === today ? [actuel] : listAt(t.id, d, actuel)).every((r) => enService(r, d)) ? 1 : 0),
    };
  });
  const activeOn = (x: Item, d: string) => (d === today ? x.created <= d : x.created < d) && x.perDay(d) > 0;
  /** Fait sur attendu un jour donné. Sans rien d'attendu (jour de création), ce qui a été fait reste affiché. */
  const cell = (items: Item[], done: Map<string, number>, d: string): DailyCell => {
    const n = (x: Item) => Math.min(done.get(`${x.id}|${d}`) ?? 0, x.perDay(d) || 1);
    const active = items.filter((x) => activeOn(x, d));
    const sum = (list: Item[], f: (x: Item) => number) => list.reduce((s, x) => s + f(x), 0);
    return {
      done: sum(active.length ? active : items.filter((x) => x.daily), n),
      expected: sum(active, (x) => x.perDay(d)),
    };
  };
  const readDone = new Map(readings.map((r) => [`${r.eq}|${r.day}`, Number(r.n)]));
  const nowHHMM = serviceHHMM(now);
  const services = new Set(
    tasks.flatMap((t) => days.filter((d) => rythme(t, d) === "service").map((d) => `${t.id}|${d}`)),
  );
  /** Le midi est fait, le service du soir ne l'est pas encore (aujourd'hui : demandé à partir de 17 h). */
  const eveningMissing = (task: string, d: string, evening: boolean) =>
    services.has(`${task}|${d}`) && !evening && evenings.has(d) && (d !== today || nowHHMM >= SERVICE_SPLIT);
  const halfDone = new Set(
    cleaned.filter((c) => eveningMissing(c.task, c.day, c.evening)).map((c) => `${c.task}|${c.day}`),
  );
  const cleanDone = new Map(
    cleaned.filter((c) => !halfDone.has(`${c.task}|${c.day}`)).map((c) => [`${c.task}|${c.day}`, 1]),
  );
  const runDone = new Map(runs.map((r) => [`${r.t}|${r.day}`, 1]));
  let cleanToday: DailyCell | null = null;
  const oilDone = byDay(oils),
    labelDone = byDay(labels),
    controlDone = byDay(controls),
    expectedDeliveries = byDay(deliveries);
  const [open, dueToday] = await Promise.all([
    openDaysOf(dbx, [establishmentId], days),
    // Aujourd'hui (H-07, audit v0.429) : le nettoyage compte les mêmes postes que la page Nettoyage et « Maintenant »,
    // y compris les postes de la semaine ou du mois qui tombent aujourd'hui. Les jours passés restent sur les postes quotidiens (K-145).
    days.includes(today) ? cleaningDueOn(ctx, establishmentId, today, dbx) : Promise.resolve(null),
  ]);
  if (dueToday) {
    const due = dueToday.filter((t) => t.due || t.doneOn > 0);
    cleanToday = {
      done: due.filter((t) => t.doneOn > 0 && !halfDone.has(`${t.task.id}|${today}`)).length,
      expected: due.length,
    };
  }
  const q = `?e=${establishmentId}`;
  return {
    days: days.map((d) => ({ day: d, open: open.has(`${establishmentId}|${d}`), today: d === today })),
    rows: [
      {
        module: "temperatures",
        label: "Relevés de température",
        href: `/haccp/releves${q}`,
        cells: days.map((d) => cell(equipItems, readDone, d)),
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
        cells: days.map((d) => (d === today && cleanToday ? cleanToday : cell(taskItems, cleanDone, d))),
      },
      {
        module: "checklists",
        label: "Listes de contrôle",
        href: `/haccp/checklists${q}`,
        cells: days.map((d) => cell(listItems, runDone, d)),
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
