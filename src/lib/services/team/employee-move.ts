/**
 * Mutation d'un salarié entre deux établissements du même compte (audit 360°, C02-033) : ce qui suit la personne quand sa
 * fiche change d'établissement, par « Transférer » comme par la liste « Établissement » de la fiche.
 * - son accès d'équipe à ALTAIR, limité à son établissement ;
 * - ses acomptes et saisies à partir du mois de la mutation, ses primes à partir du jour ;
 * - ses documents en attente de signature ;
 * - l'annonce au salarié et aux deux responsables, avec les demandes encore sans réponse (`tellEmployeeMoved`) ;
 * - la mention au journal (`employee.transfer`), d'où le registre du personnel tire la sortie d'un côté et l'entrée de l'autre.
 * À appeler dans la transaction qui change la fiche, droits et établissements déjà vérifiés par l'appelant.
 */
import { and, eq, gte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { effectivePermissions, hasPermission, type AccessContext, type Role } from "@/lib/auth/permissions";
import { isEmployeeRole } from "@/lib/team/access-parts";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPeriodOpen, PeriodClosedError } from "@/lib/services/finance/period-guard";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { tellEmployeeMoved } from "@/lib/services/team/mutation-alertes";
import { moveDeductions } from "@/lib/services/team/payroll-deductions";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Accès à ALTAIR : `suivi` = passé au nouvel établissement, `a_verifier` = laissé tel quel, `aucun` = rien à changer. */
export type MovedAccess = "suivi" | "a_verifier" | "aucun";

/**
 * L'accès d'un salarié est limité à son établissement : sans ce suivi, « Mon espace » lui était refusé après la mutation
 * (C02-033). Seuls les accès d'équipe (employé, cuisine, RH) suivent, et seulement si la personne qui transfère a
 * elle-même ces droits. L'accès d'un responsable ne change jamais tout seul : il est signalé.
 */
async function moveAccess(
  tx: Tx,
  ctx: AccessContext,
  userId: string | null,
  from: string,
  to: string,
): Promise<MovedAccess> {
  if (!userId) return "aucun";
  const M = schema.memberships,
    L = schema.membershipEstablishments;
  const [m] = await tx
    .select()
    .from(M)
    .where(and(eq(M.userId, userId), eq(M.organizationId, ctx.organizationId)));
  if (!m || m.allEstablishments) return "aucun";
  const links = (await tx.select({ id: L.establishmentId }).from(L).where(eq(L.membershipId, m.id))).map((l) => l.id);
  if (links.includes(to) && !links.includes(from)) return "aucun";
  const rights = effectivePermissions(m.role as Role, m.permissionsAdded, m.permissionsRemoved);
  if (!isEmployeeRole(m.role) || [...rights].some((p) => !hasPermission(ctx, p)))
    return links.includes(to) ? "aucun" : "a_verifier";
  await tx.delete(L).where(and(eq(L.membershipId, m.id), eq(L.establishmentId, from)));
  await tx.insert(L).values({ membershipId: m.id, establishmentId: to }).onConflictDoNothing();
  return "suivi";
}

export async function moveEmployee(
  tx: Tx,
  ctx: AccessContext,
  e: { id: string; userId: string | null; establishmentId: string },
  to: string,
  date: string,
  /** Erreur du module appelant, pour que son écran affiche le motif du refus. */
  toError: (message: string) => Error = (m) => new PeriodClosedError(m),
): Promise<MovedAccess> {
  const from = e.establishmentId;
  // Une mutation enregistrée après coup, mais datée avant la précédente, laissait le salarié au mauvais restaurant entre les
  // deux dates (CA02-14). Même jour admis : c'est ainsi qu'on revient sur une mutation faite par erreur.
  const last = (await employeeTransfers(ctx.organizationId, tx, e.id))
    .map((t) => t.date)
    .sort()
    .at(-1);
  if (last && date < last)
    throw toError(
      `Ce salarié a déjà été transféré le ${last.split("-").reverse().join("/")} : choisissez cette date ou une date plus récente.`,
    );
  // Saisies, primes et absences changent de restaurant à partir de cette date : ni l'ancien ni le nouveau ne doit avoir de mois
  // verrouillé depuis, sinon une paie déjà arrêtée changerait (CA02-12).
  for (const est of [from, to])
    await assertPeriodOpen(tx, ctx.organizationId, est, { from: date, to: "9999-12-31" }, toError);
  const access = await moveAccess(tx, ctx, e.userId, from, to);
  const deductions = await moveDeductions(tx, {
    organizationId: ctx.organizationId,
    employeeId: e.id,
    from,
    to,
    month: date.slice(0, 7),
  });
  const B = schema.payrollBonuses;
  const bonuses = await tx
    .update(B)
    .set({ establishmentId: to })
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.employeeId, e.id),
        eq(B.establishmentId, from),
        gte(B.date, date),
      ),
    )
    .returning({ id: B.id });
  // Un document en attente de signature suit aussi : sinon le nouveau restaurant ne peut ni le relancer ni l'annuler (C02-038).
  const S = schema.signatureRequests;
  await tx
    .update(S)
    .set({ establishmentId: to })
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.employeeId, e.id),
        eq(S.establishmentId, from),
        eq(S.status, "en_attente"),
      ),
    );
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "employee.transfer",
    entityType: "employee",
    entityId: e.id,
    establishmentId: to,
    before: { establishmentId: from },
    after: { establishmentId: to, date, access, deductions, bonuses: bonuses.length },
  });
  await tellEmployeeMoved(tx, ctx, e.id, from, to);
  return access;
}
