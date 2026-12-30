/**
 * HX-08 (v0.612) : registres attendus / faits / manquants sur une période, pour le dossier remis au contrôleur.
 *
 * - Températures : chaque équipement suivi attend `readings_per_day` relevés par jour (relevés de sonde compris) ;
 *   au-delà, un relevé de plus ne comble pas le manque d'un autre équipement.
 * - Nettoyage : chaque poste « chaque jour » ou « après chaque service » attend au moins un passage par jour, et un passage
 *   du soir après chaque service quand il y avait un service du soir (même règle que l'action corrective automatique).
 * - Listes de contrôle : chaque liste en service attend un passage par jour, comme le Suivi par jour (C01-336).
 * - Jour = journée de service, de 4 h à 4 h (C01-001). Un contrôle refait après un écart n'est pas une tournée (C01-002).
 * - Jours fermés exclus, même règle que la détection automatique (`openDaysOf`) ; un équipement ou un poste compte à partir
 *   du lendemain de sa création et jusqu'à son retrait. Le jour en cours n'est pas jugé (journée pas finie).
 * - Un réglage changé (relevés par jour, rythme, retrait, remise en service) ne rejuge pas les jours d'avant (C01-201).
 * - « En retard » : saisie reçue plus de 15 minutes après l'heure indiquée (HX-02), pour les trois registres (C01-364).
 * Lecture seule ; droits haccp.view, filtrage organisation et établissement.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import type { Period } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";
import { enService, reglagesPasses, relevesAttendus, rythmeQuotidien } from "@/lib/services/haccp/reglages-passes";
import { eveningServiceDays } from "@/lib/services/haccp/evening-service";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { serviceDayBetween, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { SERVICE_SPLIT } from "@/lib/haccp/rules";
import { LATE_ENTRY_MINUTES } from "@/lib/haccp/offline-time";

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const lateCount = (declaredAt: AnyPgColumn, receivedAt: AnyPgColumn) =>
  sql<number>`count(*) filter (where ${receivedAt} > ${declaredAt} + make_interval(mins => ${LATE_ENTRY_MINUTES}))::int`;

export type RegisterTotals = { expected: number; done: number; late: number; missing: number };
export type IncompleteDay = {
  day: string;
  temperatures: number;
  cleaning: number;
  checklists: number;
  details: string[];
  corrective: string | null;
};
export type Completeness = {
  /** Jours jugés (ouverts, passés) / jours fermés exclus. */
  openDays: number;
  closedDays: string[];
  temperatures: RegisterTotals;
  cleaning: RegisterTotals;
  checklists: RegisterTotals;
  incompleteDays: IncompleteDay[];
};

function countReadings(total: RegisterTotals, r: { n: number; late: number } | undefined, per: number) {
  const n = Number(r?.n ?? 0);
  const done = Math.min(n, per);
  total.expected += per;
  total.done += done;
  total.late += Number(r?.late ?? 0);
  return { n, done };
}

/** Nettoyage d'un jour : null s'il est fait, sinon la précision à écrire après son nom (« (soir) » ou rien). */
function countCleaning(
  total: RegisterTotals,
  c: { late: number; evening: number } | undefined,
  eveningDue: boolean,
): string | null {
  total.expected += 1;
  total.late += Number(c?.late ?? 0);
  const eveningMissing = !!c && eveningDue && Number(c.evening) === 0;
  if (c && !eveningMissing) {
    total.done += 1;
    return null;
  }
  return eveningMissing ? " (soir)" : "";
}

export async function registerCompleteness(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<Completeness> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = serviceDay(now);
  const days: string[] = [];
  for (let d = period.from; d <= period.to && d < today; d = nextDay(d)) days.push(d);
  const out: Completeness = {
    openDays: 0,
    closedDays: [],
    temperatures: { expected: 0, done: 0, late: 0, missing: 0 },
    cleaning: { expected: 0, done: 0, late: 0, missing: 0 },
    checklists: { expected: 0, done: 0, late: 0, missing: 0 },
    incompleteDays: [],
  };
  if (!days.length) return out;
  const first = days[0]!,
    last = days[days.length - 1]!;

  const E = schema.equipment,
    R = schema.temperatureReadings;
  const eqs = await dbx
    .select({
      id: E.id,
      name: E.name,
      per: E.readingsPerDay,
      tracked: E.tempTracked,
      createdAt: E.createdAt,
      archivedAt: E.archivedAt,
    })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId)));
  const readDay = sql<string>`${serviceDayOf(R.readAt)}::text`;
  const readings = eqs.length
    ? await dbx
        .select({
          eq: R.equipmentId,
          day: readDay,
          n: sql<number>`(count(*) filter (where ${countsAsRound(R)}))::int`,
          late: lateCount(R.readAt, R.createdAt),
        })
        .from(R)
        .where(
          and(
            eq(R.organizationId, ctx.organizationId),
            eq(R.establishmentId, establishmentId),
            sql`${R.cancelledAt} IS NULL`,
            serviceDayBetween(R.readAt, first, last),
          ),
        )
        .groupBy(R.equipmentId, readDay)
    : [];
  const rk = new Map(readings.map((r) => [`${r.eq}|${r.day}`, r]));

  const T = schema.cleaningTasks,
    Z = schema.cleaningZones,
    C = schema.cleaningRecords;
  const tasks = await dbx
    .select({
      id: T.id,
      name: T.name,
      freq: T.frequency,
      zoneId: Z.id,
      zone: Z.name,
      createdAt: T.createdAt,
      archivedAt: T.archivedAt,
      zoneArchivedAt: Z.archivedAt,
    })
    .from(T)
    .innerJoin(Z, eq(Z.id, T.zoneId))
    .where(and(eq(T.organizationId, ctx.organizationId), eq(Z.establishmentId, establishmentId)));
  const CT = schema.checklistTemplates,
    CR = schema.checklistRuns;
  const lists = await dbx
    .select({ id: CT.id, name: CT.name, createdAt: CT.createdAt, archivedAt: CT.archivedAt })
    .from(CT)
    .where(and(eq(CT.organizationId, ctx.organizationId), eq(CT.establishmentId, establishmentId)));
  const runDay = sql<string>`${serviceDayOf(CR.doneAt)}::text`;
  const runs = lists.length
    ? await dbx
        .select({ list: CR.templateId, day: runDay, late: lateCount(CR.doneAt, CR.createdAt) })
        .from(CR)
        .where(
          and(
            eq(CR.organizationId, ctx.organizationId),
            eq(CR.establishmentId, establishmentId),
            sql`${CR.cancelledAt} IS NULL`,
            serviceDayBetween(CR.doneAt, first, last),
          ),
        )
        .groupBy(CR.templateId, runDay)
    : [];
  const filled = new Map(runs.map((r) => [`${r.list}|${r.day}`, r]));
  // Chaque jour est jugé avec les réglages qui valaient ce jour-là (C01-201).
  const org = [ctx.organizationId];
  const [eqAt, taskAt, zoneAt, listAt] = await Promise.all([
    reglagesPasses(
      dbx,
      org,
      "equipment",
      eqs.map((e) => e.id),
      first,
    ),
    reglagesPasses(
      dbx,
      org,
      "cleaning_task",
      tasks.map((t) => t.id),
      first,
    ),
    reglagesPasses(dbx, org, "cleaning_zone", [...new Set(tasks.map((t) => t.zoneId))], first),
    reglagesPasses(
      dbx,
      org,
      "checklist_template",
      lists.map((l) => l.id),
      first,
    ),
  ]);
  const doneDay = sql<string>`${serviceDayOf(C.doneAt)}::text`;
  const cleaned = tasks.length
    ? await dbx
        .select({
          task: C.taskId,
          day: doneDay,
          n: sql<number>`count(*)::int`,
          late: lateCount(C.doneAt, C.createdAt),
          evening: sql<number>`(count(*) filter (where ${serviceTimeOf(C.doneAt)} >= ${SERVICE_SPLIT}))::int`,
        })
        .from(C)
        .where(
          and(
            eq(C.organizationId, ctx.organizationId),
            inArray(
              C.taskId,
              tasks.map((t) => t.id),
            ),
            sql`${C.cancelledAt} IS NULL`,
            serviceDayBetween(C.doneAt, first, last),
          ),
        )
        .groupBy(C.taskId, doneDay)
    : [];
  const ck = new Map(cleaned.map((c) => [`${c.task}|${c.day}`, c]));
  // Même règle que la détection automatique (HACCP-03) : « après chaque service » attend aussi un passage du soir quand
  // quelqu'un était au planning après 18 h.
  const evenings = tasks.length
    ? await eveningServiceDays(dbx, ctx.organizationId, establishmentId, first, last)
    : new Set<string>();

  const CA = schema.haccpCorrectiveActions;
  const keys = days.flatMap((d) => [
    `releves_manquants:${establishmentId}:${d}`,
    `nettoyage_manquant:${establishmentId}:${d}`,
  ]);
  const actions = await dbx
    .select({ key: CA.dedupKey, closedAt: CA.closedAt, proposedAt: CA.proposedAt, actionTaken: CA.actionTaken })
    .from(CA)
    .where(and(eq(CA.organizationId, ctx.organizationId), inArray(CA.dedupKey, keys)));
  const byKey = new Map(actions.map((a) => [a.key, a]));
  const caText = (k: string) => {
    const a = byKey.get(k);
    if (!a) return null;
    return a.closedAt
      ? `traitée : ${a.actionTaken ?? ""}`.trim()
      : a.proposedAt
        ? "action proposée, à valider"
        : "ouverte, à traiter";
  };

  const open = await openDaysOf(dbx, [establishmentId], days);
  for (const day of days) {
    if (!open.has(`${establishmentId}|${day}`)) {
      out.closedDays.push(day);
      continue;
    }
    out.openDays++;
    const details: string[] = [];
    let tMissing = 0,
      cMissing = 0,
      lMissing = 0;
    for (const e of eqs) {
      if (serviceDay(e.createdAt) >= day) continue;
      const per = relevesAttendus(
        eqAt(e.id, day, { archivedAt: e.archivedAt, readingsPerDay: e.per, tempTracked: e.tracked }),
        day,
      );
      if (!per) continue;
      const { n, done } = countReadings(out.temperatures, rk.get(`${e.id}|${day}`), per);
      if (done < per) {
        tMissing += per - done;
        details.push(`${e.name} ${n}/${per}`);
      }
    }
    for (const t of tasks) {
      if (serviceDay(t.createdAt) >= day) continue;
      const rythme = rythmeQuotidien(
        taskAt(t.id, day, { archivedAt: t.archivedAt, frequency: t.freq }),
        zoneAt(t.zoneId, day, { archivedAt: t.zoneArchivedAt }),
        day,
      );
      if (!rythme) continue;
      const missing = countCleaning(out.cleaning, ck.get(`${t.id}|${day}`), rythme === "service" && evenings.has(day));
      if (missing === null) continue;
      cMissing += 1;
      details.push(`nettoyage ${t.zone} › ${t.name}${missing}`);
    }
    for (const l of lists) {
      if (serviceDay(l.createdAt) >= day) continue;
      if (!listAt(l.id, day, { archivedAt: l.archivedAt }).every((r) => enService(r, day))) continue;
      out.checklists.expected += 1;
      out.checklists.late += Number(filled.get(`${l.id}|${day}`)?.late ?? 0);
      if (filled.has(`${l.id}|${day}`)) out.checklists.done += 1;
      else {
        lMissing += 1;
        details.push(`liste « ${l.name} »`);
      }
    }
    out.checklists.missing += lMissing;
    out.temperatures.missing += tMissing;
    out.cleaning.missing += cMissing;
    if (tMissing || cMissing || lMissing) {
      const ca = [
        tMissing ? caText(`releves_manquants:${establishmentId}:${day}`) : null,
        cMissing ? caText(`nettoyage_manquant:${establishmentId}:${day}`) : null,
      ].filter(Boolean);
      out.incompleteDays.push({
        day,
        temperatures: tMissing,
        cleaning: cMissing,
        checklists: lMissing,
        details,
        // Relevés et nettoyage au même point : dit une fois, pas « ouverte, à traiter ; ouverte, à traiter ».
        corrective: ca.length ? [...new Set(ca)].join(" ; ") : null,
      });
    }
  }
  return out;
}
