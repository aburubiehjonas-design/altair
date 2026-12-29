/**
 * Sortie d'un salarié : dès que sa fiche sort des effectifs (archivée, ou dernier contrat terminé à une date passée),
 * son accès à ALTAIR pour CETTE organisation est retiré (appartenance supprimée, invitations annulées, sessions fermées)
 * et son code PIN de pointeuse est supprimé. Le compte lui-même et tout l'historique restent (audit, pointages, documents).
 *
 * Garde-fous (mêmes règles que l'administration des membres) : jamais le propriétaire, jamais soi-même,
 * un administrateur seulement par le propriétaire ; sans « members.manage » (responsable), seul l'accès d'un rôle d'équipe
 * (chef, employé, cuisine, lecture seule) est retiré ; un appelant limité à certains établissements ne retire pas l'accès
 * d'un membre qui voit plus que lui. Dans ces cas l'accès est conservé et l'audit le dit (« employee.exit_access_kept »).
 * Le code PIN est toujours supprimé. Une fin de contrat arrivée à échéance (planificateur) retire toujours l'accès, sauf
 * au propriétaire : un salarié sorti des effectifs ne garde jamais son accès faute d'auteur connu. Quand un accès est
 * conservé, les responsables des membres sont prévenus pour le retirer eux-mêmes.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { surveillerAppareils } from "@/lib/services/account/tablets-arret";
import { closeInvites } from "@/lib/services/account/close-invites";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { parisDate, parisHHMM } from "@/lib/team/clock";
import { addDays } from "@/lib/team/planning";
import { chacun } from "@/lib/ops/chacun";
import { hasPermission, memberSubject, type Permission, type Role } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { tellAccessClosed } from "@/lib/services/team/depart-annonce";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Executor = DB | Tx;

/**
 * Qui provoque la sortie : un membre (userId, rôle, périmètre ; null = tous les établissements) ou le planificateur
 * (userId null). Pour le planificateur, `rightsOf` porte les droits de la personne qui a saisi la fin de contrat (null si inconnue).
 */
export type ExitActor = {
  organizationId: string;
  userId: string | null;
  role: Role | null;
  establishmentIds: readonly string[] | null;
  /** Droits individuels de ce membre (accès ajoutés ou retirés par le propriétaire) ; absents = droits du rôle. */
  permissions?: ReadonlySet<Permission> | null;
  rightsOf?: {
    userId: string;
    role: Role;
    permissions?: ReadonlySet<Permission> | null;
    establishmentIds: readonly string[] | null;
  } | null;
};

export type ExitOutcome = {
  membership: "revoked" | "kept_owner" | "kept_self" | "kept_admin" | "kept_role" | "kept_scope" | "none";
  pinRemoved: boolean;
};

/** Rôles d'équipe dont l'accès peut être retiré par un responsable sans « members.manage ». */
const TEAM_ROLES: readonly Role[] = ["chef", "staff", "cuisine", "rh", "viewer"];

/** Membre concerné : rôle, compte et périmètre (null = tous les établissements). */
export type ExitMember = { role: Role; userId: string; establishmentIds: readonly string[] | null };

/** Pourquoi l'accès est conservé, ou null s'il peut être retiré (mêmes règles que members.ts). */
export function exitKeepReason(
  member: ExitMember,
  actor: Pick<ExitActor, "userId" | "role" | "permissions" | "establishmentIds" | "rightsOf">,
): ExitOutcome["membership"] | null {
  if (member.role === "owner") return "kept_owner";
  // Planificateur : le contrat est terminé, l'accès part (seul le propriétaire le garde).
  if (actor.userId === null) return null;
  const who =
    actor.userId !== null
      ? {
          userId: actor.userId,
          role: actor.role,
          permissions: actor.permissions,
          establishmentIds: actor.establishmentIds,
        }
      : (actor.rightsOf ?? null);
  if (who && member.userId === who.userId) return "kept_self";
  if (member.role === "admin" && who?.role !== "owner") return "kept_admin";
  if (!who?.role || !hasPermission({ role: who.role, permissions: who.permissions }, "members.manage")) {
    if (!TEAM_ROLES.includes(member.role)) return "kept_role";
  }
  const scope = who ? who.establishmentIds : [];
  if (scope !== null) {
    const allowed = new Set(scope);
    if (member.establishmentIds === null || !member.establishmentIds.every((id) => allowed.has(id)))
      return "kept_scope";
  }
  return null;
}

/**
 * Retire l'accès et le code PIN d'un salarié sorti. À appeler dans la transaction qui le sort des effectifs.
 * L'appelant a déjà vérifié la permission, l'organisation et l'établissement de la fiche.
 */
export async function offboardEmployee(
  tx: Executor,
  actor: ExitActor,
  employee: { id: string; userId: string | null },
): Promise<ExitOutcome> {
  const org = actor.organizationId;
  const pins = await tx
    .delete(schema.clockPins)
    .where(and(eq(schema.clockPins.employeeId, employee.id), eq(schema.clockPins.organizationId, org)))
    .returning({ id: schema.clockPins.employeeId });
  let membership: ExitOutcome["membership"] = "none";
  let revokedRole: Role | null = null;
  if (employee.userId) {
    const userId = employee.userId;
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, org)));
    if (m) {
      const scope = m.allEstablishments
        ? null
        : (
            await tx
              .select({ id: schema.membershipEstablishments.establishmentId })
              .from(schema.membershipEstablishments)
              .where(eq(schema.membershipEstablishments.membershipId, m.id))
          ).map((r) => r.id);
      const keep = exitKeepReason({ role: m.role as Role, userId, establishmentIds: scope }, actor);
      if (keep) membership = keep;
      else {
        // Avant le retrait : une alerte ne part qu'à un membre.
        await tellAccessClosed(tx, org, { id: employee.id, userId });
        const direAppareils = await surveillerAppareils(tx, org, userId);
        await tx.delete(schema.memberships).where(eq(schema.memberships.id, m.id));
        await direAppareils();
        membership = "revoked";
        revokedRole = m.role as Role;
      }
    }
    if (membership === "revoked" || membership === "none") {
      // Plus aucun lien d'invitation ni session ouverte pour cette organisation.
      await closeInvites(tx, userId, org);
      await tx
        .delete(schema.sessions)
        .where(and(eq(schema.sessions.userId, userId), eq(schema.sessions.organizationId, org)));
    }
  }
  const outcome: ExitOutcome = { membership, pinRemoved: pins.length > 0 };
  if (membership.startsWith("kept_") && membership !== "kept_owner" && membership !== "kept_self") {
    // Accès conservé faute de droits suffisants : les responsables des membres doivent le retirer.
    const [emp] = await tx
      .select({
        first: schema.employees.firstName,
        last: schema.employees.lastName,
        birth: schema.employees.birthName,
        establishmentId: schema.employees.establishmentId,
      })
      .from(schema.employees)
      .where(eq(schema.employees.id, employee.id));
    const name = emp ? `${emp.first} ${emp.last || emp.birth}`.trim() : "un salarié sorti";
    // Ceux de son restaurant ; un responsable d'un autre restaurant n'a pas à connaître son départ.
    const managers = await membersWith(tx, org, "members.manage", emp?.establishmentId, actor.userId);
    await dispatchNotification(tx, org, managers, {
      category: "securite",
      kind: "acces_conserve",
      title: `Accès à retirer : ${name}`,
      body: "Ce salarié est sorti des effectifs mais garde son accès à ALTAIR. Retirez-le dans Réglages › Équipe et accès.",
      href: `/administration/membres?membre=${employee.userId}`,
    });
  }
  if (outcome.pinRemoved || membership !== "none") {
    // Le code PIN n'est jamais journalisé, seulement sa suppression.
    await writeAudit(tx, {
      organizationId: org,
      userId: actor.userId,
      action: membership.startsWith("kept_") ? "employee.exit_access_kept" : "employee.exit_offboard",
      entityType: "employee",
      entityId: employee.id,
      after: {
        userId: employee.userId,
        membership,
        revokedRole,
        pinRemoved: outcome.pinRemoved,
        by: actor.userId ? "member" : "scheduler",
        ...(actor.userId ? {} : { rightsOf: actor.rightsOf?.userId ?? null }),
      },
    });
  }
  return outcome;
}

/** Fenêtre du planificateur : seules les fins de contrat des 7 derniers jours sont appliquées (pas de rattrapage massif d'anciens cas). */
export const EXIT_WINDOW_DAYS = 7;

/**
 * Jour à passer à `runEmployeeExits` : celui de Paris, une fois midi passé, sinon la veille. Le dernier service finit souvent après
 * minuit : sorti à minuit, le salarié ne pouvait plus pointer son départ, ni sur la borne ni sur son téléphone (tour 186).
 */
export function exitDay(now: Date): string {
  const today = parisDate(now);
  return parisHHMM(now) < "12:00" ? addDays(today, -1) : today;
}

/** Droits de la personne qui a saisi la fin du dernier contrat (dernier audit « contract.end »), si elle est encore membre. */
async function endEnteredBy(tx: Executor, organizationId: string, employeeId: string): Promise<ExitActor["rightsOf"]> {
  const a = schema.auditLog,
    c = schema.employeeContracts;
  const [last] = await tx
    .select({ userId: a.userId })
    .from(a)
    .where(
      and(
        eq(a.organizationId, organizationId),
        eq(a.action, "contract.end"),
        eq(a.entityType, "employee_contract"),
        sql`${a.entityId} IN (SELECT ${c.id}::text FROM ${c} WHERE ${c.employeeId} = ${employeeId})`,
      ),
    )
    .orderBy(desc(a.createdAt))
    .limit(1);
  if (!last?.userId) return null;
  const [m] = await tx
    .select()
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, last.userId), eq(schema.memberships.organizationId, organizationId)));
  if (!m) return null;
  const scope = m.allEstablishments
    ? null
    : (
        await tx
          .select({ id: schema.membershipEstablishments.establishmentId })
          .from(schema.membershipEstablishments)
          .where(eq(schema.membershipEstablishments.membershipId, m.id))
      ).map((r) => r.id);
  return { userId: last.userId, ...memberSubject(m), establishmentIds: scope };
}

/**
 * Planificateur : sort des effectifs les salariés dont le dernier contrat s'est terminé avant aujourd'hui
 * (fin saisie à l'avance, dans les EXIT_WINDOW_DAYS derniers jours), puis retire leur accès et leur code PIN avec les droits
 * de la personne qui a saisi la fin. Un salarié réintégré (audit « employee.restore ») après la fin de son dernier contrat
 * n'est pas ressorti : c'est une réintégration voulue, en attente d'un nouveau contrat. Toutes organisations, audit sans auteur.
 */
export async function runEmployeeExits(today: string, dbx: DB = defaultDb): Promise<number> {
  const e = schema.employees,
    c = schema.employeeContracts,
    a = schema.auditLog;
  const lastEnd = sql`(SELECT max(coalesce(${c.endDate}, '9999-12-31')) FROM ${c} WHERE ${c.employeeId} = ${e.id})`;
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - EXIT_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const aSortir = and(
    isNull(e.archivedAt),
    sql`${lastEnd} < ${today}`,
    sql`${lastEnd} >= ${since}`,
    sql`NOT EXISTS (SELECT 1 FROM ${a} WHERE ${a.organizationId} = ${e.organizationId} AND ${a.action} = 'employee.restore'
        AND ${a.entityType} = 'employee' AND ${a.entityId} = ${e.id}::text
        AND ${a.createdAt} >= (${lastEnd}::timestamp AT TIME ZONE 'Europe/Paris'))`,
  );
  const due = await dbx.select({ id: e.id, organizationId: e.organizationId, userId: e.userId }).from(e).where(aSortir);
  const suite = chacun("sorties de salariés");
  let n = 0;
  for (const emp of due) {
    await suite.essayer(
      `salarié ${emp.id}`,
      async () => {
        await dbx.transaction(async (tx) => {
          // Fiche tenue comme pour un contrat, puis relue (C12-376) : un contrat enregistré à cet instant n'empêchait pas la sortie,
          // et le salarié perdait son accès le jour où il reprenait.
          await unSeulGeste(tx, `contrat:${emp.id}`);
          await tx.select({ id: e.id }).from(e).where(eq(e.id, emp.id)).for("no key update");
          const [row] = await tx
            .update(e)
            .set({ archivedAt: new Date(), updatedAt: new Date() })
            .where(and(eq(e.id, emp.id), eq(e.organizationId, emp.organizationId), aSortir))
            .returning({ id: e.id, userId: e.userId });
          if (!row) return;
          await writeAudit(tx, {
            organizationId: emp.organizationId,
            userId: null,
            action: "employee.archive",
            entityType: "employee",
            entityId: emp.id,
            after: { reason: "contrat terminé", today },
          });
          const rightsOf = await endEnteredBy(tx, emp.organizationId, emp.id);
          await offboardEmployee(
            tx,
            { organizationId: emp.organizationId, userId: null, role: null, establishmentIds: null, rightsOf },
            row,
          );
          n++;
        });
      },
      emp.organizationId,
    );
  }
  suite.conclure();
  return n;
}
