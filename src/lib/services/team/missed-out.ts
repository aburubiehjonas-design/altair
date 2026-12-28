/**
 * Départ oublié (tour 105) : le salarié est prévenu, une seule fois par service. Sans départ, sa journée reste à 0 h
 * jusqu'à ce que son responsable la corrige, et personne ne le lui disait.
 *
 * Passe du planificateur : une heure après la fin prévue d'un shift publié, si son dernier pointage n'est pas un départ. Le soir
 * même, le rappel propose de pointer ; après la nuit, l'heure n'est plus celle du départ : il propose de la dire au responsable.
 * Rien n'est pointé à la place du salarié. Mémoire : le journal d'audit, sans nouvelle table.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, mustReach } from "@/lib/services/core/notification-commun";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { parisHHMM } from "@/lib/team/clock";
import { missedOutShift } from "@/lib/team/missed-out";
import { addDays, mondayOf, shiftInstants } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

const S = schema.shifts,
  E = schema.employees,
  CE = schema.clockEvents,
  W = schema.planningWeeks,
  Q = schema.clockQrSettings,
  L = schema.auditLog;
const ACTION = "clock.missed_out_reminder";
const hm = (t: string) => t.slice(0, 5).replace(":", " h ");
/** Le téléphone garde le silence de 23 h à 7 h : un rappel écrit le soir arriverait au matin avec le mauvais conseil. */
const FROM_HOUR = 8,
  TO_HOUR = 23;

export async function runMissedOutReminders(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const hour = Number(parisHHMM(now).slice(0, 2));
  if (hour < FROM_HOUR || hour >= TO_HOUR) return 0;
  const today = todayParis(now);
  const yesterday = addDays(today, -1);
  const shifts = await dbx
    .select({
      id: S.id,
      org: S.organizationId,
      est: S.establishmentId,
      place: schema.establishments.name,
      employeeId: E.id,
      userId: E.userId,
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
      phone: Q.phoneEnabled,
    })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, S.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, S.establishmentId))
    .innerJoin(
      W,
      and(
        eq(W.establishmentId, S.establishmentId),
        inArray(W.weekStart, [...new Set([mondayOf(yesterday), mondayOf(today)])]),
        sql`${S.date} between ${W.weekStart} and ${W.weekStart} + 6`,
        isNotNull(W.publishedAt),
        sql`(${W.publishedTeams} is null or ${S.team} = any(${W.publishedTeams}))`,
      ),
    )
    .leftJoin(Q, eq(Q.establishmentId, S.establishmentId))
    .where(
      and(
        gte(S.date, yesterday),
        lte(S.date, today),
        eq(schema.organizations.isDemo, false),
        organisationOuverte(S.organizationId),
        isNotNull(E.userId),
        isNull(E.archivedAt),
        isNull(S.validatedAt),
        eq(S.noShow, false),
        expectedShift(),
      ),
    );
  if (!shifts.length) return 0;
  const events = await dbx
    .select({ e: CE.employeeId, est: CE.establishmentId, day: CE.day, kind: CE.kind, at: CE.at })
    .from(CE)
    .where(
      and(
        inArray(CE.employeeId, [...new Set(shifts.map((s) => s.employeeId))]),
        gte(CE.day, yesterday),
        lte(CE.day, today),
        ne(CE.status, "annule"),
      ),
    )
    .orderBy(asc(CE.at));
  type Row = (typeof shifts)[number];
  const byDay = new Map<string, Row[]>();
  for (const s of shifts) {
    const k = `${s.employeeId}|${s.est}|${s.date}`;
    byDay.set(k, [...(byDay.get(k) ?? []), s]);
  }
  const due: { shift: Row; since: Date; sameEvening: boolean }[] = [];
  for (const [k, list] of byDay) {
    const last = events.findLast((x) => `${x.e}|${x.est}|${x.day}` === k);
    if (!last || last.kind === "out") continue;
    // Reparti ailleurs ou revenu le lendemain : il a pointé depuis, l'heure manquante se voit dans « Mes heures ».
    if (events.some((x) => x.e === last.e && x.at > last.at)) continue;
    const found = missedOutShift(list, last.at, now);
    if (found) due.push({ ...found, since: last.at });
  }
  let sent = 0;
  const suite = chacun("départs oubliés");
  for (const d of due) {
    try {
      if (await remind(d, now, dbx)) sent++;
    } catch (e) {
      // Un salarié en échec n'empêche pas le rappel des autres.
      suite.rater(`shift ${d.shift.id}`, e);
    }
  }
  suite.conclure();
  return sent;

  async function remind({ shift: s, since, sameEvening }: (typeof due)[number], at: Date, base: DB): Promise<boolean> {
    const end = shiftInstants(s.date, s.startTime, s.endTime).end.toISOString();
    return ifSomeoneTold(base, async (tx) => {
      // Deux passages en même temps : le second attend, puis lit la marque du premier.
      await tx.select({ id: S.id }).from(S).where(eq(S.id, s.id)).for("no key update");
      const [done] = await tx
        .select({ id: L.id })
        .from(L)
        .where(
          and(
            eq(L.organizationId, s.org),
            eq(L.entityType, "employee"),
            eq(L.entityId, s.employeeId),
            eq(L.action, ACTION),
            sql`${L.after}->>'shiftId' = ${s.id}`,
            // Service prolongé depuis (C16-279) : la personne travaillait encore, l'oubli à la nouvelle fin est à dire.
            sql`coalesce((${L.after}->>'end')::timestamptz, 'infinity') >= ${end}::timestamptz`,
          ),
        )
        .limit(1);
      if (done) return false;
      // La date plutôt que « hier » : l'alerte reste deux jours dans la cloche (C16-318).
      const day = s.date.split("-").reverse().slice(0, 2).join("/");
      const arrived = `${s.place} : dernier pointage à ${hm(parisHHMM(since))}, pas de départ.`;
      mustReach(
        await dispatchNotification(tx, s.org, [s.userId!], {
          category: "planning",
          kind: "depart_oublie",
          title: sameEvening
            ? `Départ du ${day} non pointé : votre shift finissait à ${hm(s.endTime)}`
            : `Votre départ du ${day} n'est pas pointé`,
          body: sameEvening
            ? `${arrived} Si vous venez de finir, ${s.phone ? "pointez avec votre téléphone ou sur la borne" : "pointez sur la borne"}. Plus tard, dites plutôt l'heure dans « Mes heures ».`
            : `${arrived} Dites votre heure de départ à votre responsable dans « Mes heures » : il corrigera.`,
          href: sameEvening && s.phone ? "/mon-planning/pointer" : `/mon-planning/heures?mois=${s.date.slice(0, 7)}`,
          email: false,
        }),
      );
      await writeAudit(tx, {
        organizationId: s.org,
        userId: null,
        action: ACTION,
        entityType: "employee",
        entityId: s.employeeId,
        after: { shiftId: s.id, date: s.date, end },
      });
      return true;
    });
  }
}
