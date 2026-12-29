/**
 * Salarié de moins de 18 ans encore pointé après l'heure de nuit (tour 210) : 22 h, 20 h avant 16 ans (L3163-1, L3163-2). Le
 * planning le signale à l'avance et la paie en fin de mois, mais le soir même personne ne le disait au responsable.
 * Service prévu après 22 h : l'établissement compte sur la dérogation, qui s'arrête à 23 h 30 (R3163-2) ; l'alerte aussi attend 23 h 30.
 *
 * Passe du planificateur, une seule alerte par soir et par restaurant. Mémoire : le journal d'audit. Rien n'est pointé à sa place.
 */
import { and, asc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { aLieu } from "@/lib/format/lieu";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { parisHHMM, serviceDay } from "@/lib/team/clock";
import { DEROGATION_END, lateLimit } from "@/lib/team/mineurs";
import { shiftInstants } from "@/lib/team/planning";

const CE = schema.clockEvents,
  E = schema.employees,
  S = schema.shifts,
  L = schema.auditLog;
const ACTION = "clock.minor_late_alert";
/** Le temps de se changer et de pointer son départ. */
const GRACE_MS = 10 * 60_000;
const hm = (t: string) => t.slice(0, 5).replace(":", " h ");

export async function runMinorLateAlerts(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const hour = Number(parisHHMM(now).slice(0, 2));
  // Au-delà de 2 h, c'est un départ oublié : le rappel du matin s'en charge.
  if (hour < 20 && hour >= 2) return 0;
  const day = serviceDay(now);
  const events = await dbx
    .select({
      org: CE.organizationId,
      est: CE.establishmentId,
      place: schema.establishments.name,
      employeeId: E.id,
      firstName: E.firstName,
      lastName: E.lastName,
      birthDate: E.birthDate,
      kind: CE.kind,
      at: CE.at,
    })
    .from(CE)
    .innerJoin(E, eq(E.id, CE.employeeId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, CE.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, CE.establishmentId))
    .where(
      and(
        eq(CE.day, day),
        ne(CE.status, "annule"),
        gt(E.birthDate, sql`(${day}::date - interval '18 years')::date`),
        isNull(E.archivedAt),
        eq(schema.organizations.isDemo, false),
        organisationOuverte(CE.organizationId),
      ),
    )
    .orderBy(asc(CE.at));
  // Dernier pointage de chacun, tous restaurants : parti d'ici et arrivé là-bas, il n'est plus que là-bas.
  const last = new Map(events.map((e) => [e.employeeId, e]));
  let sent = 0;
  const suite = chacun("mineurs encore pointés le soir");
  for (const e of last.values()) {
    if (e.kind === "out") continue;
    try {
      if (await tell(e)) sent++;
    } catch (err) {
      suite.rater(`salarié ${e.employeeId}`, err);
    }
  }
  suite.conclure();
  return sent;

  async function tell(e: (typeof events)[number]): Promise<boolean> {
    const planned = await dbx
      .select({ startTime: S.startTime, endTime: S.endTime })
      .from(S)
      .where(and(eq(S.employeeId, e.employeeId), eq(S.establishmentId, e.est), eq(S.date, day)));
    const limit = lateLimit(e.birthDate!, day, planned);
    if (!limit || now.getTime() < shiftInstants(day, limit, "23:59").start.getTime() + GRACE_MS) return false;
    return ifSomeoneTold(dbx, async (tx) => {
      // Deux passages en même temps : le second attend, puis lit la marque du premier.
      await tx.select({ id: E.id }).from(E).where(eq(E.id, e.employeeId)).for("no key update");
      const [done] = await tx
        .select({ id: L.id })
        .from(L)
        .where(
          and(
            eq(L.organizationId, e.org),
            eq(L.entityType, "employee"),
            eq(L.entityId, e.employeeId),
            eq(L.action, ACTION),
            sql`${L.after}->>'day' = ${day}`,
            sql`${L.after}->>'establishmentId' = ${e.est}`,
          ),
        )
        .limit(1);
      if (done) return false;
      const managers = await membersWith(tx, e.org, "clock.manage", e.est);
      const why =
        limit === DEROGATION_END
          ? "Moins de 18 ans : même avec la dérogation de l'inspection du travail, la journée finit à 23 h 30."
          : `Moins de ${limit === "20:00" ? 16 : 18} ans : pas de travail entre ${hm(limit)} et 6 h.`;
      mustReach(
        await dispatchNotification(tx, e.org, managers, {
          category: "planning",
          kind: "mineur_tard",
          title: `Encore pointé après ${hm(limit)} ${aLieu(e.place)} : ${e.firstName} ${e.lastName.toUpperCase()}`,
          body: `${why} Dites-lui d'arrêter. S'il est déjà parti, ajoutez son départ.`,
          href: `/pointeuse?e=${e.est}&d=${day}&s=${e.employeeId}`,
          establishmentId: e.est,
          email: false,
          nightOk: true,
        }),
      );
      await writeAudit(tx, {
        organizationId: e.org,
        userId: null,
        action: ACTION,
        entityType: "employee",
        entityId: e.employeeId,
        establishmentId: e.est,
        after: { day, establishmentId: e.est, limit },
      });
      return true;
    });
  }
}
