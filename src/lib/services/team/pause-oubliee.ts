/**
 * Fin de pause oubliée (tour 220) : le salarié est prévenu pendant son service, une seule fois par pause. L'écran « Pointer » le
 * disait déjà, mais seulement à qui l'ouvrait : au départ, trois heures de travail étaient passées en pause. Rien n'est pointé à
 * sa place. Passe du planificateur. Mémoire : le journal d'audit, sans nouvelle table.
 */
import { and, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, mustReach } from "@/lib/services/core/notification-commun";
import { publishedToEmployee } from "@/lib/services/team/expected-shifts";
import { parisHHMM } from "@/lib/team/clock";
import { longBreakShift } from "@/lib/team/pause-oubliee";
import { mondayOf } from "@/lib/team/planning";

const S = schema.shifts,
  E = schema.employees,
  W = schema.planningWeeks,
  CE = schema.clockEvents,
  Q = schema.clockQrSettings,
  L = schema.auditLog;
const ACTION = "clock.break_reminder";
/** De 23 h à 7 h le téléphone garde le silence : le rappel arriverait après le service. */
const FROM_HOUR = 7,
  TO_HOUR = 23;

export async function runLongBreakReminders(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const hour = Number(parisHHMM(now).slice(0, 2));
  if (hour < FROM_HOUR || hour >= TO_HOUR) return 0;
  // Dernier pointage de chacun depuis douze heures : ceux qui sont encore en pause.
  const last = await dbx
    .selectDistinctOn([CE.employeeId], {
      id: CE.id,
      org: CE.organizationId,
      est: CE.establishmentId,
      day: CE.day,
      kind: CE.kind,
      at: CE.at,
      employeeId: CE.employeeId,
      userId: E.userId,
      place: schema.establishments.name,
      phone: Q.phoneEnabled,
    })
    .from(CE)
    .innerJoin(E, and(eq(E.id, CE.employeeId), isNull(E.archivedAt)))
    .innerJoin(schema.organizations, eq(schema.organizations.id, CE.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, CE.establishmentId))
    .leftJoin(Q, eq(Q.establishmentId, CE.establishmentId))
    .where(
      and(
        gte(CE.at, new Date(now.getTime() - 12 * 3600_000)),
        ne(CE.status, "annule"),
        eq(schema.organizations.isDemo, false),
        organisationOuverte(CE.organizationId),
      ),
    )
    .orderBy(CE.employeeId, desc(CE.at));
  const paused = last.filter((x) => x.kind === "break_start" && x.userId && now.getTime() - x.at.getTime() >= 3600_000);
  if (!paused.length) return 0;
  const days = [...new Set(paused.map((x) => x.day))];
  const shifts = await dbx
    .select({
      employeeId: S.employeeId,
      est: S.establishmentId,
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
      breakMinutes: S.breakMinutes,
    })
    .from(S)
    .innerJoin(
      W,
      and(
        eq(W.establishmentId, S.establishmentId),
        inArray(W.weekStart, [...new Set(days.map(mondayOf))]),
        sql`${S.date} between ${W.weekStart} and ${W.weekStart} + 6`,
      ),
    )
    .where(
      and(
        inArray(
          S.employeeId,
          paused.map((x) => x.employeeId),
        ),
        inArray(S.date, days),
        isNull(S.validatedAt),
        publishedToEmployee(),
      ),
    );
  let sent = 0;
  const suite = chacun("pauses oubliées");
  for (const p of paused) {
    const mine = shifts.filter((s) => s.employeeId === p.employeeId && s.est === p.est && s.date === p.day);
    if (!longBreakShift(mine, p.at, now)) continue;
    try {
      if (await remind(p)) sent++;
    } catch (e) {
      suite.rater(`salarié ${p.employeeId}`, e);
    }
  }
  suite.conclure();
  return sent;

  async function remind(p: (typeof paused)[number]): Promise<boolean> {
    return ifSomeoneTold(dbx, async (tx) => {
      // Deux passages en même temps : le second attend, puis lit la marque du premier.
      await tx.select({ id: CE.id }).from(CE).where(eq(CE.id, p.id)).for("no key update");
      const [done] = await tx
        .select({ id: L.id })
        .from(L)
        .where(
          and(eq(L.organizationId, p.org), eq(L.entityType, "clock_event"), eq(L.entityId, p.id), eq(L.action, ACTION)),
        )
        .limit(1);
      if (done) return false;
      mustReach(
        await dispatchNotification(tx, p.org, [p.userId!], {
          category: "planning",
          kind: "pause_longue",
          title: `Votre pause dure depuis ${parisHHMM(p.at).replace(":", " h ")}`,
          body: `${p.place} : si vous avez repris, pointez la fin de pause ${p.phone ? "avec votre téléphone ou sur la borne" : "sur la borne"}, et dites l'heure à votre responsable. Sinon, tout ce temps compte en pause.`,
          href: p.phone ? "/mon-planning/pointer" : "/mon-planning",
          email: false,
        }),
      );
      await writeAudit(tx, {
        organizationId: p.org,
        userId: null,
        action: ACTION,
        entityType: "clock_event",
        entityId: p.id,
        after: { employeeId: p.employeeId, day: p.day },
      });
      return true;
    });
  }
}
