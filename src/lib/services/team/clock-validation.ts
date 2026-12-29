import { chacun } from "@/lib/ops/chacun";
import { sql, and, eq, asc, gt, gte, isNotNull, inArray, lt, notInArray, or, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { farFromPlan, repeatedPending, serviceMinutes, sessionRange, parisHHMM, serviceDay } from "@/lib/team/clock";
import { assignSessions, shiftRange } from "@/lib/team/emargement";
import { writeAudit } from "@/lib/services/core/audit";
import { validateShift } from "@/lib/services/team/planning-validation";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { closedMonthsIn, assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { addDays } from "@/lib/team/development";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { isoDate, ClockError, fullName } from "@/lib/services/team/clock-commun";
import { dayBoard } from "@/lib/services/team/clock-tableaux";

/**
 * Journées où des pointages hors ligne attendent un accord, de la plus ancienne à la plus récente (AP-109). Celles d'un mois clos
 * n'y sont pas : elles ne peuvent plus être acceptées.
 */
export async function pendingPunchDays(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const CE = schema.clockEvents;
  const days = await dbx
    .select({ day: CE.day, count: sql<number>`count(*)::int` })
    .from(CE)
    .where(
      and(
        eq(CE.organizationId, ctx.organizationId),
        eq(CE.establishmentId, establishmentId),
        eq(CE.status, "a_valider"),
      ),
    )
    .groupBy(CE.day)
    .orderBy(asc(CE.day));
  if (!days.length) return days;
  const closed = await closedMonthsIn(
    dbx,
    ctx.organizationId,
    establishmentId,
    days[0]!.day,
    days[days.length - 1]!.day,
  );
  return days.filter((d) => !closed.includes(d.day.slice(0, 7)));
}

/**
 * Accepte d'un coup les pointages hors ligne d'une journée (AP-107). Une soirée sans réseau en laissait plusieurs dizaines à
 * accepter un par un. Un pointage qui en répète un autre reste à part (`leftAside`). Renvoie aussi les salariés dont les heures du jour étaient déjà validées : elles n'ont pas changé.
 */
export async function approveDay(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, d, (m) => new ClockError(m));
  const CE = schema.clockEvents,
    S = schema.shifts,
    E = schema.employees;
  const ofDay = and(eq(CE.organizationId, ctx.organizationId), eq(CE.establishmentId, establishmentId), eq(CE.day, d));
  const { done: rows, leftAside } = await dbx.transaction(async (tx) => {
    const all = await tx
      .select({ id: CE.id, employeeId: CE.employeeId, kind: CE.kind, at: CE.at, status: CE.status })
      .from(CE)
      .where(ofDay);
    const aside = [...new Set(all.map((e) => e.employeeId))].flatMap((id) => [
      ...repeatedPending(all.filter((e) => e.employeeId === id)),
    ]);
    const done = await tx
      .update(CE)
      .set({ status: "ok", reviewedBy: ctx.userId, reviewedAt: now })
      .where(and(ofDay, eq(CE.status, "a_valider"), aside.length ? notInArray(CE.id, aside) : undefined))
      .returning();
    for (const row of done)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.approve",
        entityType: "clock_event",
        entityId: row.id,
        before: { ...row, status: "a_valider", reviewedBy: null, reviewedAt: null },
        after: row,
      });
    return { done, leftAside: aside.length };
  });
  if (!rows.length)
    throw new ClockError(
      leftAside
        ? "Ces pointages en répètent d'autres déjà faits : validez-les ou annulez-les un par un dans Pointeuse."
        : "Aucun pointage n'attend votre accord pour cette journée.",
    );
  const already = await dbx
    .selectDistinct({ id: E.id, firstName: E.firstName, lastName: E.lastName, birthName: E.birthName })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.date, d),
        isNotNull(S.validatedAt),
        inArray(E.id, [...new Set(rows.map((r) => r.employeeId))]),
      ),
    );
  return {
    approved: rows.length,
    leftAside,
    alreadyValidated: already.map(fullName),
    employeeIds: [...new Set(rows.map((r) => r.employeeId))],
  };
}

/**
 * Reporte les heures pointées dans le planning (heures réelles) pour les shifts non validés de la journée.
 * Un salarié n'est reporté que si sa journée est complète : toutes les périodes terminées, aucun pointage à valider ni
 * incohérence. Coupure : chaque service reçoit ses périodes ; un service jamais pointé reste à valider à la main.
 */
export async function applyToPlanning(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Report en retard : ces salariés seulement, et la personne qui vient de compléter leur journée. */
  late?: { only: readonly string[]; completedBy: string },
) {
  assertPermission(ctx, "clock.manage");
  if (!hasPermission(ctx, "team.manage"))
    throw new ClockError("Le report dans le planning demande le droit de gérer le planning.");
  const board = await dayBoard(ctx, establishmentId, day, now, dbx);
  let applied = 0;
  const skipped: string[] = [];
  for (const r of board.rows) {
    if (late && !late.only.includes(r.employee.id)) continue;
    const open = r.shifts.filter((s) => !s.validated);
    if (!open.length) continue;
    if (!r.sessions.length) {
      skipped.push(`${r.employee.name} : aucun pointage`);
      continue;
    }
    if (r.blocking.length || r.worked === null) {
      skipped.push(`${r.employee.name} : ${r.blocking[0] ?? "journée incomplète"}`);
      continue;
    }
    // Coupure : chaque service reçoit ses propres périodes. Une période à cheval sur deux services reste à la main.
    const { byShift } = assignSessions(r.shifts, r.sessions, now, day);
    const ranges = r.shifts.map(shiftRange);
    const astride = r.sessions.some((x) => {
      const w = sessionRange(x, 0, day);
      return ranges.filter((g) => w.start < g.end && w.end > g.start).length > 1;
    });
    if (astride) {
      skipped.push(`${r.employee.name} : une période pointée couvre deux services`);
      continue;
    }
    const far = farFromPlan(r.shifts, r.sessions, day);
    if (far.length) {
      skipped.push(`${r.employee.name} : ${far[0]!.replace(/^./, (c) => c.toLowerCase())}, à vérifier`);
      continue;
    }
    for (const s of open) {
      const mine = byShift.get(s.id) ?? [];
      if (!mine.length) {
        skipped.push(`${r.employee.name} : service de ${s.startTime} sans pointage`);
        continue;
      }
      const first = mine[0]!,
        last = mine[mine.length - 1]!;
      const span = Math.round((last.end!.getTime() - first.start.getTime()) / 60000);
      const worked = mine.reduce((t, x) => t + (x.workedMinutes ?? 0), 0);
      // Repas : ceux prévus sur le service, et au moins un si le salarié a coché son repas en partant, comme à l'émargement
      // (C02-068 : le report les remettait à zéro, et l'avantage en nature manquait à la paie).
      const ends = new Set(mine.map((x) => x.end!.getTime()));
      const ate = r.events.some(
        (e) => e.status === "ok" && e.kind === "out" && e.mealTaken === true && ends.has(e.at.getTime()),
      );
      try {
        await validateShift(
          ctx,
          s.id,
          {
            actualStart: parisHHMM(first.start),
            actualEnd: parisHHMM(last.end!),
            actualBreakMinutes: Math.max(0, span - worked),
            meals: ate ? Math.max(1, s.meals) : s.meals,
          },
          dbx,
        );
        applied++;
      } catch (e) {
        // Un service refusé (arrivée et départ à la même minute…) reste à la main, sans priver les autres du report (C02-069).
        if (!(e instanceof DomainError)) throw e;
        skipped.push(`${r.employee.name} : ${e.message}`);
      }
    }
  }
  if (late && !applied) return { applied, skipped };
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    // Celle qui a complété la journée, pas celle dont le report automatique emprunte les droits (tour 27).
    userId: late ? late.completedBy : ctx.userId,
    action: late ? "clock.apply_late" : "clock.apply_planning",
    entityType: "establishment",
    entityId: establishmentId,
    after: { day, applied, skipped },
  });
  return { applied, skipped };
}

/* ───────────── Report automatique des heures pointées dans le planning ───────────── */

/** Heure de Paris à partir de laquelle la journée de service de la veille est reportée (fermetures tardives terminées). */
export const AUTO_APPLY_HOUR = 6;

/** Après la fin prévue d'un service de nuit : le temps de pointer le départ, puis celui de finir s'il est encore au travail. */
const NIGHT_MARGIN_MINUTES = 60,
  NIGHT_OVERRUN_MINUTES = 240;

/**
 * Établissements dont un service de nuit de `day` n'est pas terminé (21 h à 7 h, passe de 6 h). La journée était reportée puis
 * marquée faite sans lui : ses heures n'arrivaient jamais au planning (tour 22). Une arrivée encore sans départ est attendue
 * jusqu'à quatre heures après la fin prévue (parti à 8 h 20 au lieu de 7 h, tour 23) ; au-delà, c'est un départ oublié.
 */
async function nightStillOn(establishments: string[], day: string, now: Date, dbx: DB): Promise<Set<string>> {
  if (!establishments.length) return new Set();
  const S = schema.shifts,
    CE = schema.clockEvents;
  const rows = await dbx
    .select({
      establishmentId: S.establishmentId,
      startTime: S.startTime,
      endTime: S.endTime,
      // Dernier pointage de la journée, à accepter compris : autre chose qu'un départ, la personne est encore là.
      last: sql<
        string | null
      >`(select ce.kind from ${CE} ce where ce.employee_id = ${S.employeeId} and ce.day = ${S.date}
        and ce.establishment_id = ${S.establishmentId} and ce.status <> 'annule' order by ce.at desc limit 1)`,
    })
    .from(S)
    .where(
      and(
        inArray(S.establishmentId, establishments),
        eq(S.date, day),
        isNotNull(S.employeeId),
        isNull(S.validatedAt),
        expectedShift(),
      ),
    );
  const minute = 1440 + serviceMinutes(parisHHMM(now));
  const margin = (last: string | null) =>
    last !== null && last !== "out" ? NIGHT_OVERRUN_MINUTES : NIGHT_MARGIN_MINUTES;
  return new Set(rows.filter((x) => shiftRange(x).end + margin(x.last) > minute).map((x) => x.establishmentId));
}

/** Au plus un mois repris après une fermeture : au-delà, la paie est faite. */
const CATCH_UP_DAYS = 31;

/** Journées pointées depuis le dernier report, avant la veille : la société était fermée, ou le serveur arrêté. */
async function missedDays(r: typeof schema.clockQrSettings.$inferSelect, day: string, dbx: DB): Promise<string[]> {
  if (!r.autoAppliedDay) return [];
  const CE = schema.clockEvents;
  const rows = await dbx
    .selectDistinct({ day: CE.day })
    .from(CE)
    .where(
      and(
        eq(CE.organizationId, r.organizationId),
        eq(CE.establishmentId, r.establishmentId),
        gt(CE.day, r.autoAppliedDay),
        gte(CE.day, addDays(day, -CATCH_UP_DAYS)),
        lt(CE.day, day),
      ),
    )
    .orderBy(asc(CE.day));
  return rows.map((x) => x.day);
}

/** La personne qui a activé le report, si elle a encore les droits de le faire. */
async function autoActor(r: typeof schema.clockQrSettings.$inferSelect, dbx: DB): Promise<AccessContext | null> {
  const actor = r.autoApplyBy ? await loadAccessContext(r.autoApplyBy, r.organizationId, dbx) : null;
  return actor &&
    hasPermission(actor, "clock.manage") &&
    hasPermission(actor, "team.manage") &&
    (actor.establishmentIds === null || actor.establishmentIds.includes(r.establishmentId))
    ? actor
    : null;
}

/**
 * Journée complétée après le passage du matin (tour 26) : pointages de la borne arrivés après une coupure puis acceptés, ou départ
 * oublié ajouté à la main. Le report automatique ne revient jamais sur un jour déjà fait : ces heures manquaient au planning, donc à
 * la paie, sans que rien ne le dise. Mêmes règles, pour ces salariés seulement ; null quand le matin s'en chargera, ou sans report.
 */
export async function applyLate(
  ctx: AccessContext,
  v: { establishmentId: string; day: string; employeeIds: readonly string[] },
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ applied: number; skipped: string[] } | null> {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const Q = schema.clockQrSettings;
  const [r] = await dbx
    .select()
    .from(Q)
    .where(
      and(eq(Q.organizationId, ctx.organizationId), eq(Q.establishmentId, v.establishmentId), eq(Q.autoApply, true)),
    );
  if (!r?.autoAppliedDay || v.day > r.autoAppliedDay || v.day < addDays(r.autoAppliedDay, -CATCH_UP_DAYS)) return null;
  const actor = hasPermission(ctx, "team.manage") ? ctx : await autoActor(r, dbx);
  if (!actor) return null;
  try {
    return await applyToPlanning(actor, v.establishmentId, v.day, now, dbx, {
      only: v.employeeIds,
      completedBy: ctx.userId,
    });
  } catch (e) {
    // Planning verrouillé : le pointage est bien enregistré, seul le report reste à la main.
    if (e instanceof DomainError) return { applied: 0, skipped: [e.message] };
    throw e;
  }
}

/**
 * Chaque matin, reporte dans le planning les heures pointées de la veille (journées complètes seulement, mêmes règles
 * que le bouton « Reporter »), pour les établissements qui l'ont activé. Agit avec les droits de la personne qui a activé
 * le report ; si elle ne les a plus, rien n'est reporté et l'audit le dit. Une seule passe par jour et par établissement.
 * Société fermée (suspendue, accès arrêté) : rien n'est fait ni marqué. À la réouverture, les journées pointées depuis le
 * dernier report sont reprises (C14-275 : celles de la veille de la suspension manquaient à la paie).
 */
export async function runClockAutoApply(now: Date = new Date(), dbx: DB = defaultDb) {
  if (Number(parisHHMM(now).slice(0, 2)) < AUTO_APPLY_HOUR) return { establishments: 0, applied: 0 };
  const today = serviceDay(now);
  const day = addDays(today, -1);
  const rows = await dbx
    .select()
    .from(schema.clockQrSettings)
    .where(
      and(
        eq(schema.clockQrSettings.autoApply, true),
        organisationOuverte(schema.clockQrSettings.organizationId),
        or(isNull(schema.clockQrSettings.autoAppliedDay), sql`${schema.clockQrSettings.autoAppliedDay} < ${day}`),
      ),
    );
  let establishments = 0,
    applied = 0;
  const suite = chacun("report des pointages");
  const night = await nightStillOn(
    rows.map((r) => r.establishmentId),
    day,
    now,
    dbx,
  );
  for (const r of rows) {
    // Repris à la passe suivante, un quart d'heure plus tard : la journée n'est pas marquée faite.
    if (night.has(r.establishmentId)) continue;
    // Marquée faite après coup, réussie ou refusée : une erreur ne relance pas le report toutes les 15 minutes, mais un serveur
    // redémarré au milieu le reprend (C12-088, les heures du jour manquaient). Un service déjà reporté n'est pas refait.
    const marquer = () =>
      dbx
        .update(schema.clockQrSettings)
        .set({ autoAppliedDay: day })
        .where(
          and(
            eq(schema.clockQrSettings.establishmentId, r.establishmentId),
            or(isNull(schema.clockQrSettings.autoAppliedDay), sql`${schema.clockQrSettings.autoAppliedDay} < ${day}`),
          ),
        );
    try {
      const actor = await autoActor(r, dbx);
      if (!actor) {
        await writeAudit(dbx, {
          organizationId: r.organizationId,
          userId: null,
          action: "clock.auto_apply_skipped",
          entityType: "establishment",
          entityId: r.establishmentId,
          after: { day, reason: "droits de la personne qui a activé le report" },
        });
        await marquer();
        continue;
      }
      establishments++;
      for (const d of [...(await missedDays(r, day, dbx)), day])
        try {
          applied += (await applyToPlanning(actor, r.establishmentId, d, now, dbx)).applied;
        } catch (e) {
          // Refus normal (planning verrouillé…) : la personne le voit dans l'émargement. Une vraie erreur est signalée (C12-028).
          if (e instanceof DomainError) console.warn("[pointeuse:report-auto]", r.establishmentId, e.message);
          else suite.rater(`établissement ${r.establishmentId}`, e);
        }
    } catch (e) {
      suite.rater(`établissement ${r.establishmentId}`, e);
    }
    await marquer().catch((e) => suite.rater(`établissement ${r.establishmentId}, journée faite`, e));
  }
  suite.conclure();
  return { establishments, applied };
}
