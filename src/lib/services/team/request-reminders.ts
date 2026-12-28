/**
 * Demandes d'absence et d'acompte restées sans réponse (audit 360°, chantier 16, C16-113). Les responsables étaient prévenus une
 * fois, à l'envoi ; une alerte manquée laissait le salarié attendre sans fin. Un seul rappel par demande, entre 8 h et 20 h
 * (Paris) : après trois jours, ou dès le lendemain quand l'absence commence dans les deux jours.
 *
 * Même sorte, même titre et même fin de texte que la demande : la réponse règle aussi le rappel (`settleNotifications`).
 * Mémoire : le journal d'audit, sans nouvelle table.
 */
import { and, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { Permission } from "@/lib/auth/permissions";
import { organisationOuverte } from "@/lib/services/core/access";
import { chacun } from "@/lib/ops/chacun";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { absenceAskedMail, absenceTitle } from "@/lib/services/team/employee-demandes";
import { describeRequest } from "@/lib/services/team/employee-commun";
import { advanceAskedMail, advanceNotice } from "@/lib/services/team/payroll-deductions";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

const FROM_HOUR = 8,
  TO_HOUR = 20;
const HOUR = 3_600_000,
  DAY = 24 * HOUR;
const WAIT_MS = 3 * DAY;
/** Absence toute proche : le rappel part après une nuit sans réponse. */
const SOON_DAYS = 2,
  SOON_WAIT_MS = 12 * HOUR;
/** Plus ancienne, la demande est abandonnée ou réglée de vive voix : pas de rappels en rafale. */
const MAX_AGE_MS = 14 * DAY;

const R = schema.absenceRequests,
  P = schema.payrollDeductions,
  E = schema.employees,
  O = schema.organizations,
  L = schema.auditLog;

interface Waiting {
  id: string;
  org: string;
  est: string;
  employeeId: string;
  requester: string | null;
  createdAt: Date;
  kind: "absence_demande" | "acompte_demande";
  action: string;
  permission: Permission;
  href: string;
  title: string;
  body: string;
  /** E-mail d'un responsable qui n'a relié aucun téléphone. */
  mail: ReturnType<typeof absenceAskedMail>;
}

export async function runRequestReminders(
  now = new Date(),
  opts: { hour?: number } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  if (opts.hour !== undefined && (opts.hour < FROM_HOUR || opts.hour > TO_HOUR)) return 0;
  const today = todayParis(now);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
  const open = and(isNull(E.archivedAt), eq(O.isDemo, false), organisationOuverte(E.organizationId));
  const notYet = (id: typeof R.id | typeof P.id, action: string) =>
    sql`not exists (select 1 from ${L} l where l.organization_id = ${E.organizationId} and l.entity_type = 'employee'
      and l.entity_id = ${E.id}::text and l.action = ${action} and l.after->>'id' = ${id}::text)`;
  // Demande du matin même (C16-188) : douze heures après, à 20 h, le rappel la disait « sans réponse depuis hier ».
  const beforeToday = sql`(${R.createdAt} at time zone 'Europe/Paris')::date < ${today}::date`;
  const absences = await dbx
    .select({ r: R, e: E })
    .from(R)
    .innerJoin(E, eq(E.id, R.employeeId))
    .innerJoin(O, eq(O.id, R.organizationId))
    .where(
      and(
        open,
        eq(R.status, "en_attente"),
        gte(R.endDate, today),
        gte(R.createdAt, ago(MAX_AGE_MS)),
        or(
          lte(R.createdAt, ago(WAIT_MS)),
          and(lte(R.startDate, addDays(today, SOON_DAYS)), lte(R.createdAt, ago(SOON_WAIT_MS)), beforeToday),
        ),
        notYet(R.id, "absence_request.reminder"),
      ),
    );
  const advances = await dbx
    .select({ r: P, e: E })
    .from(P)
    .innerJoin(E, eq(E.id, P.employeeId))
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(
      and(
        open,
        eq(P.kind, "acompte"),
        eq(P.status, "demande"),
        gte(P.createdAt, ago(MAX_AGE_MS)),
        lte(P.createdAt, ago(WAIT_MS)),
        notYet(P.id, "payroll.acompte.reminder"),
      ),
    );
  const list: Waiting[] = [
    ...absences.map(({ r, e }) => ({
      id: r.id,
      org: r.organizationId,
      est: e.establishmentId,
      employeeId: e.id,
      requester: e.userId,
      createdAt: r.createdAt,
      kind: "absence_demande" as const,
      action: "absence_request.reminder",
      permission: "team.manage" as const,
      href: "/equipe/demandes",
      title: absenceTitle(e),
      body: describeRequest(r),
      mail: absenceAskedMail(e),
    })),
    ...advances.map(({ r, e }) => ({
      id: r.id,
      org: r.organizationId,
      est: r.establishmentId,
      employeeId: e.id,
      requester: e.userId,
      createdAt: r.createdAt,
      kind: "acompte_demande" as const,
      action: "payroll.acompte.reminder",
      permission: "team.sensitive" as const,
      href: "/rh/acomptes",
      ...advanceNotice(e, r.amount, r.monthFrom),
      mail: advanceAskedMail(e),
    })),
  ];
  let sent = 0;
  const suite = chacun("demandes sans réponse");
  for (const w of list) {
    try {
      if (await remind(w, now, dbx)) sent++;
    } catch (e) {
      // Une demande en échec n'empêche pas le rappel des autres.
      suite.rater(`demande ${w.id}`, e);
    }
  }
  suite.conclure();
  return sent;
}

async function remind(w: Waiting, now: Date, dbx: DB): Promise<boolean> {
  return ifSomeoneTold(dbx, async (tx) => {
    // Une réponse arrivée entre-temps l'emporte ; une réponse en cours attend la fin de cet envoi, puis le règle.
    const table = w.kind === "absence_demande" ? R : P;
    const [still] = await tx
      .select({ status: table.status })
      .from(table)
      .where(eq(table.id, w.id))
      .for("no key update");
    if (still?.status !== (w.kind === "absence_demande" ? "en_attente" : "demande")) return false;
    // Deux passages du planificateur en même temps : le second lit la marque du premier.
    const [done] = await tx
      .select({ id: L.id })
      .from(L)
      .where(
        and(
          eq(L.organizationId, w.org),
          eq(L.entityType, "employee"),
          eq(L.entityId, w.employeeId),
          eq(L.action, w.action),
          sql`${L.after}->>'id' = ${w.id}`,
        ),
      )
      .limit(1);
    if (done) return false;
    const users = await membersWith(tx, w.org, w.permission, w.est, w.requester);
    // Le rappel remplace la demande encore non lue : une seule ligne à traiter dans la cloche.
    await settleNotifications(tx, w.org, { kinds: [w.kind], title: w.title, body: w.body, userIds: users });
    // La date plutôt que « depuis hier » : le rappel peut être lu plusieurs jours après (C16-318).
    const since = todayParis(w.createdAt).split("-").reverse().slice(0, 2).join("/");
    const told = await dispatchNotification(tx, w.org, users, {
      category: "absences",
      kind: w.kind,
      title: w.title,
      body: `Sans réponse depuis le ${since} · ${w.body}`,
      href: w.href,
      establishmentId: w.est,
      emailSansTelephone: true,
      email: w.mail,
    });
    // Sujet coupé par tous, ou personne pour répondre : rien n'est noté, le rappel partira dès que quelqu'un le reçoit (C16-200).
    mustReach(told);
    await writeAudit(tx, {
      organizationId: w.org,
      userId: null,
      action: w.action,
      entityType: "employee",
      entityId: w.employeeId,
      establishmentId: w.est,
      after: { id: w.id },
      source: "planificateur",
    });
    return true;
  });
}
