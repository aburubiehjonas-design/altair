/**
 * Retard annoncé (tour 219) : le salarié choisit son heure d'arrivée, ses responsables la reçoivent. Avant, un salarié bloqué
 * dans les transports recevait « Pensez à pointer… ou prévenez votre responsable » sans moyen de le faire, et le responsable
 * lisait « Oubli de pointage ». Une heure seulement, pas de texte libre : ce n'est pas une messagerie. Le planning ne change pas
 * et rien n'est pointé. Mémoire : le journal d'audit, sans nouvelle table.
 */
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { requireOwnEstablishment } from "@/lib/services/core/scope";
import { ClockError } from "@/lib/services/team/clock-commun";
import { awayAtStart, expectedShift, publishedToEmployee } from "@/lib/services/team/expected-shifts";
import { myEmployee } from "@/lib/services/team/my-employee";
import { canTellLate, EARLY_IN_MS, lateOptions } from "@/lib/team/annonce-retard";
import { parisHHMM } from "@/lib/team/clock";
import { addDays, mondayOf, shiftInstants } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

const S = schema.shifts,
  W = schema.planningWeeks,
  CE = schema.clockEvents,
  L = schema.auditLog;
const ACTION = "shift.late_told",
  KIND = "retard_annonce";
const hm = (t: string) => t.slice(0, 5).replace(":", " h ");

/** Arrivées annoncées par ces shifts : la dernière l'emporte. Une annonce faite avant un nouvel horaire ne vaut plus. */
export async function toldArrivals(
  shifts: readonly { id: string; employeeId: string | null; startTime: string }[],
  dbx: Pick<DB, "select"> = defaultDb,
): Promise<Map<string, Date>> {
  const who = [...new Set(shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])))];
  if (!who.length) return new Map();
  const rows = await dbx
    .select({ who: L.entityId, after: L.after })
    .from(L)
    .where(
      and(
        eq(L.entityType, "employee"),
        inArray(L.entityId, who),
        eq(L.action, ACTION),
        inArray(
          sql`${L.after}->>'shiftId'`,
          shifts.map((s) => s.id),
        ),
      ),
    )
    .orderBy(asc(L.createdAt));
  const out = new Map<string, Date>();
  for (const r of rows) {
    const a = r.after as { shiftId: string; start: string; arrival: string };
    const s = shifts.find((x) => x.id === a.shiftId);
    if (s && s.employeeId === r.who && s.startTime.slice(0, 5) === a.start) out.set(a.shiftId, new Date(a.arrival));
  }
  return out;
}

/** Son prochain service, s'il peut encore être annoncé en retard : ni arrivé, ni absent, ni brouillon. */
async function lateShift(ctx: AccessContext, now: Date, dbx: DB) {
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt) return null;
  await requireOwnEstablishment(ctx, me, dbx);
  const today = todayParis(now);
  // Hier compris : après minuit, un service qui a commencé la veille au soir.
  const days = [addDays(today, -1), today, addDays(today, 1)];
  const [shifts, events] = await Promise.all([
    dbx
      .select({ id: S.id, est: S.establishmentId, date: S.date, startTime: S.startTime, endTime: S.endTime })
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
          eq(S.organizationId, ctx.organizationId),
          eq(S.employeeId, me.id),
          inArray(S.date, days),
          isNull(S.validatedAt),
          eq(S.noShow, false),
          publishedToEmployee(),
          expectedShift(),
          sql`not ${awayAtStart()}`,
        ),
      )
      .orderBy(asc(S.date), asc(S.startTime)),
    dbx
      .select({ kind: CE.kind, at: CE.at })
      .from(CE)
      .where(
        and(
          eq(CE.organizationId, ctx.organizationId),
          eq(CE.employeeId, me.id),
          gte(CE.day, days[0]!),
          ne(CE.status, "annule"),
        ),
      )
      .orderBy(desc(CE.at)),
  ]);
  const arrived = (s: (typeof shifts)[number]) => {
    const from = shiftInstants(s.date, s.startTime, s.endTime).start.getTime() - EARLY_IN_MS;
    return events.some((e) => e.kind === "in" && e.at.getTime() >= from);
  };
  const shift = shifts.find((s) => canTellLate(s, now) && !arrived(s));
  if (!shift) return null;
  // Encore à son service précédent : il est sur place.
  if (events[0] && events[0].kind !== "out" && now.getTime() - events[0].at.getTime() < 12 * 3600_000) return null;
  return { me, shift };
}

export interface MyLate {
  shiftId: string;
  /** « 11:00 » */ start: string;
  /** Heures d'arrivée proposées, « 11:20 ». */ options: string[];
  /** Déjà annoncée. */ told: string | null;
}

/** Ce que Mon planning propose au salarié avant son service, ou juste après son début ; null sinon. */
export async function myLateOffer(
  ctx: AccessContext,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<MyLate | null> {
  assertPermission(ctx, "self.view");
  const found = await lateShift(ctx, now, dbx);
  if (!found) return null;
  const { me, shift } = found;
  const told = (await toldArrivals([{ ...shift, employeeId: me.id }], dbx)).get(shift.id);
  return {
    shiftId: shift.id,
    start: shift.startTime.slice(0, 5),
    options: lateOptions(shift, now).map((o) => o.time),
    told: told ? parisHHMM(told) : null,
  };
}

const inputSchema = z.object({
  shiftId: z.string().uuid("Service inconnu."),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choisissez votre heure d'arrivée."),
});

/** Le salarié annonce son arrivée : « vers 11 h 20 ». Changée ensuite, la nouvelle heure remplace l'ancienne. */
export async function tellLate(
  ctx: AccessContext,
  input: z.input<typeof inputSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ time: string }> {
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = inputSchema.parse(input);
  const found = await lateShift(ctx, now, dbx);
  if (!found || found.shift.id !== v.shiftId)
    throw new ClockError("Ce service a changé, ou votre arrivée est déjà pointée : la page vient d'être mise à jour.");
  const { me, shift } = found;
  const { start, end } = shiftInstants(shift.date, shift.startTime, shift.endTime);
  // L'heure seule est envoyée : elle tombe dans le service, le lendemain s'il passe minuit.
  const arrival = [0, 1]
    .map((d) => shiftInstants(addDays(shift.date, d), v.time, v.time).start)
    .find((at) => at > start && at < end);
  if (!arrival) throw new ClockError(`Choisissez une heure pendant votre service, après ${hm(shift.startTime)}.`);
  // Page ouverte depuis dix minutes : l'heure choisie peut être juste passée, pas plus.
  if (now.getTime() - arrival.getTime() > 5 * 60_000)
    throw new ClockError("Cette heure est déjà passée : choisissez-en une autre.");
  await dbx.transaction(async (tx) => {
    const managers = await membersWith(tx, ctx.organizationId, "clock.manage", shift.est, ctx.userId);
    if (!managers.length)
      throw new ClockError("Aucun responsable ne peut le recevoir dans ALTAIR : appelez votre restaurant.");
    const href = `/pointeuse/emargement?e=${shift.est}&d=${shift.date}&s=${me.id}`;
    const again = (await toldArrivals([{ ...shift, employeeId: me.id }], tx)).get(shift.id);
    // Même heure touchée deux fois : déjà dite.
    if (again?.getTime() === arrival.getTime()) return;
    await settleNotifications(tx, ctx.organizationId, { kinds: [KIND], href });
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "planning",
      kind: KIND,
      title: `${me.firstName} ${(me.lastName || me.birthName).toUpperCase()} arrivera en retard, vers ${hm(v.time)}`,
      body: `Service prévu à ${hm(shift.startTime)}.${again ? ` Avant : vers ${hm(parisHHMM(again))}.` : ""}`,
      href,
      establishmentId: shift.est,
      emailSansTelephone: true,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ACTION,
      entityType: "employee",
      entityId: me.id,
      establishmentId: shift.est,
      after: {
        shiftId: shift.id,
        date: shift.date,
        start: shift.startTime.slice(0, 5),
        arrival: arrival.toISOString(),
      },
    });
  });
  return { time: v.time };
}
