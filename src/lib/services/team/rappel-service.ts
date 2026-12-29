/**
 * Rappel avant service (tour 217), pour le salarié qui l'a demandé dans ses réglages de notifications : deux heures avant son
 * premier service publié de la journée, ou la veille à 19 h s'il commence tôt. Une seule fois par jour de travail. Rien pour un
 * jour d'absence ou de repos, un brouillon, ou s'il a déjà pointé.
 *
 * Passe du planificateur. Mémoire : le journal d'audit, sans nouvelle table.
 */
import { and, eq, gte, inArray, isNull, lte, ne, not, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import { SHIFT_PREF } from "@/lib/notify/priority";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, mustReach } from "@/lib/services/core/notification-commun";
import { awayAtStart, expectedShift, publishedToEmployee } from "@/lib/services/team/expected-shifts";
import { addDays } from "@/lib/team/planning";
import { reminderDue } from "@/lib/team/rappel-service";

const S = schema.shifts,
  E = schema.employees,
  W = schema.planningWeeks,
  P = schema.notificationPreferences,
  CE = schema.clockEvents,
  L = schema.auditLog;
const ACTION = "shift.reminder",
  KIND = "rappel_service";
/** « 7 h », « 18 h 30 » */
const hm = (t: string) => `${Number(t.slice(0, 2))} h${t.slice(3, 5) === "00" ? "" : ` ${t.slice(3, 5)}`}`;

export async function runShiftReminders(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const today = jourParis(now);
  const rows = await dbx
    .select({
      org: S.organizationId,
      employeeId: E.id,
      userId: P.userId,
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
      place: schema.establishments.name,
    })
    .from(P)
    .innerJoin(E, and(eq(E.userId, P.userId), eq(E.organizationId, P.organizationId), isNull(E.archivedAt)))
    .innerJoin(S, eq(S.employeeId, E.id))
    .innerJoin(schema.organizations, eq(schema.organizations.id, S.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, S.establishmentId))
    .innerJoin(
      W,
      and(eq(W.establishmentId, S.establishmentId), sql`${W.weekStart} = date_trunc('week', ${S.date})::date`),
    )
    .where(
      and(
        eq(P.category, SHIFT_PREF),
        eq(P.channel, "push"),
        eq(P.enabled, true),
        gte(S.date, today),
        lte(S.date, addDays(today, 1)),
        eq(schema.organizations.isDemo, false),
        organisationOuverte(S.organizationId),
        isNull(S.validatedAt),
        eq(S.noShow, false),
        publishedToEmployee(),
        expectedShift(),
        not(awayAtStart()),
      ),
    );
  if (!rows.length) return 0;
  type Row = (typeof rows)[number];
  const days = new Map<string, Row[]>();
  for (const r of rows) {
    const k = `${r.employeeId}|${r.date}`;
    days.set(k, [...(days.get(k) ?? []), r]);
  }
  const punched = new Set(
    (
      await dbx
        .select({ e: CE.employeeId, day: CE.day })
        .from(CE)
        .where(
          and(
            inArray(CE.employeeId, [...new Set(rows.map((r) => r.employeeId))]),
            gte(CE.day, today),
            ne(CE.status, "annule"),
          ),
        )
    ).map((x) => `${x.e}|${x.day}`),
  );
  let sent = 0;
  const suite = chacun("rappels avant service");
  for (const [k, list] of days) {
    if (punched.has(k)) continue;
    list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    if (!reminderDue(list[0]!, now)) continue;
    try {
      if (await remind(list)) sent++;
    } catch (e) {
      suite.rater(`salarié ${list[0]!.employeeId}`, e);
    }
  }
  suite.conclure();
  return sent;

  async function remind(list: Row[]): Promise<boolean> {
    const s = list[0]!;
    return ifSomeoneTold(dbx, async (tx) => {
      // Deux passages en même temps : le second attend, puis lit la marque du premier.
      await tx.select({ id: E.id }).from(E).where(eq(E.id, s.employeeId)).for("no key update");
      const [done] = await tx
        .select({ id: L.id })
        .from(L)
        .where(
          and(
            eq(L.organizationId, s.org),
            eq(L.entityType, "employee"),
            eq(L.entityId, s.employeeId),
            eq(L.action, ACTION),
            sql`${L.after}->>'day' = ${s.date}`,
          ),
        )
        .limit(1);
      if (done) return false;
      // Le rappel d'hier, jamais ouvert, ne sert plus.
      await settleNotifications(tx, s.org, { kinds: [KIND], userIds: [s.userId] });
      const several = new Set(list.map((x) => x.place)).size > 1;
      const hours = list.map(
        (x) => `${x.startTime.slice(0, 5)} – ${x.endTime.slice(0, 5)}${several ? ` (${x.place})` : ""}`,
      );
      mustReach(
        await dispatchNotification(tx, s.org, [s.userId], {
          category: "planning",
          kind: KIND,
          title: `${s.date > today ? "Demain" : "Aujourd'hui"}, votre service commence à ${hm(s.startTime)}`,
          body: `${hours.join(", ")}${several ? "" : `, ${s.place}`}.`,
          href: `/mon-planning?date=${s.date}`,
          email: false,
        }),
      );
      await writeAudit(tx, {
        organizationId: s.org,
        userId: null,
        action: ACTION,
        entityType: "employee",
        entityId: s.employeeId,
        after: { day: s.date, start: s.startTime },
      });
      return true;
    });
  }
}
