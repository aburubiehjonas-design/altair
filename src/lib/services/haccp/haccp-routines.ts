/**
 * HACCP (lot 5, étape 2) : plan de nettoyage, listes de contrôle, huiles de friture.
 * Mêmes règles que les relevés : horodatage serveur, auteur enregistré, jamais modifié ni supprimé, annulation avec motif.
 */
import { reglagesJour } from "@/lib/services/haccp/reglages-jour";
import { sql, and, eq, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type Freshness, freshness, checklistDue, cleaningForgotten } from "@/lib/haccp/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { serviceDayStart } from "@/lib/db/service-day";
import { nonConformFrom } from "@/lib/haccp/non-conform";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { effectiveDueBy } from "@/lib/haccp/now";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listChecklistTemplates } from "@/lib/services/haccp/haccp-listes-controle";
import { closuresOf } from "@/lib/services/haccp/haccp-routines-commun";
import { listFryers } from "@/lib/services/haccp/haccp-huiles";

/* ──────────────── Tableau de bord ──────────────── */

export type RoutineStats = {
  /** Établissement ouvert aujourd'hui (réglage, puis planning) ; fermé, rien n'est attendu. */
  open: boolean;
  cleaning: {
    last: Date | null;
    total: number;
    freshness: Freshness;
    dueToday: number;
    tasks: number;
    lateToday: string[];
    /** Postes de la semaine ou du mois : en place, jamais faits, oubliés (C01-353). */
    periodic: { total: number; neverDone: number; forgotten: string[] };
  };
  checklists: {
    last: Date | null;
    total: number;
    freshness: Freshness;
    templates: number;
    notDoneToday: string[];
    lateToday: string[];
  };
  oils: { last: Date | null; total: number; freshness: Freshness; fryers: number };
  nonConform7d: number;
  /** Même total, registre par registre. */
  nonConform: { checklists: number; huiles: number };
};

export async function routineStats(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<RoutineStats> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = schema.cleaningRecords,
    r = schema.checklistRuns,
    o = schema.oilChecks;
  const since = serviceDayStart(nonConformFrom(serviceDay(now)));
  const toDate = (v: Date | string | null) => (v ? new Date(v) : null);
  const [cs] = await dbx
    .select({ last: sql<Date | null>`max(${c.doneAt})`, total: sql<number>`count(*)::int` })
    .from(c)
    .where(and(eq(c.establishmentId, establishmentId), isNull(c.cancelledAt)));
  const [rs] = await dbx
    .select({
      last: sql<Date | null>`max(${r.doneAt})`,
      total: sql<number>`count(*)::int`,
      nc: sql<number>`count(*) filter (where ${r.noCount} > 0 and ${r.doneAt} >= ${since})::int`,
    })
    .from(r)
    .where(and(eq(r.establishmentId, establishmentId), isNull(r.cancelledAt)));
  const [os] = await dbx
    .select({
      last: sql<Date | null>`max(${o.checkedAt})`,
      total: sql<number>`count(*)::int`,
      nc: sql<number>`count(*) filter (where not ${o.conform} and ${o.checkedAt} >= ${since})::int`,
    })
    .from(o)
    .where(and(eq(o.establishmentId, establishmentId), isNull(o.cancelledAt)));
  const plan = await cleaningPlan(ctx, establishmentId, { now }, dbx);
  const tasks = plan.flatMap((z0) => z0.tasks);
  const periodic = tasks.filter((t) => t.frequency === "semaine" || t.frequency === "mois");
  const templates = await listChecklistTemplates(ctx, establishmentId, { now }, dbx);
  // C01-146 : un jour fermé, rien n'est attendu ; et une liste sans heure a son heure automatique, comme « À faire maintenant ».
  const open = await openOnDay(dbx, establishmentId, serviceDay(now));
  const closedBetween = await closuresOf(dbx, establishmentId);
  const day = await reglagesJour(dbx, establishmentId);
  const expectedTasks = open ? tasks : [];
  const expectedLists = open
    ? templates
        .filter((t) => Number(t.doneToday) === 0)
        .map((t) => ({
          name: t.template.name,
          due: effectiveDueBy(t.template.dueBy, t.template.name, day?.defaultDueBy),
        }))
    : [];
  const fryers = await listFryers(ctx, establishmentId, dbx);
  const cl = toDate(cs!.last),
    rl = toDate(rs!.last),
    ol = toDate(os!.last);
  return {
    open,
    cleaning: {
      last: cl,
      total: Number(cs!.total),
      freshness: tasks.length || cl ? freshness(cl, now) : "missing",
      dueToday: expectedTasks.filter((t) => t.due).length,
      tasks: tasks.length,
      lateToday: expectedTasks.filter((t) => t.late).map((t) => `${t.name} (avant ${t.limit})`),
      periodic: {
        total: periodic.length,
        neverDone: periodic.filter((t) => !t.lastDoneAt).length,
        forgotten: periodic
          .filter((t) =>
            cleaningForgotten(
              t.frequency,
              t.lastDoneAt && serviceDay(t.lastDoneAt),
              serviceDay(t.createdAt),
              serviceDay(now),
              closedBetween,
            ),
          )
          .map((t) => t.name),
      },
    },
    checklists: {
      last: rl,
      total: Number(rs!.total),
      freshness: freshness(rl, now),
      templates: templates.length,
      notDoneToday: expectedLists.map((l) => l.name),
      lateToday: expectedLists
        .filter((l) => checklistDue(l.due, false, serviceHHMM(now)) === "en_retard")
        .map((l) => `${l.name} (avant ${l.due})`),
    },
    oils: { last: ol, total: Number(os!.total), freshness: freshness(ol, now), fryers: fryers.length },
    nonConform7d: Number(rs!.nc) + Number(os!.nc),
    nonConform: { checklists: Number(rs!.nc), huiles: Number(os!.nc) },
  };
}
