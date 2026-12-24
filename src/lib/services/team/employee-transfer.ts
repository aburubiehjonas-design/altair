/**
 * Transfert d'un salarié vers un autre établissement du même groupe (v0.343, demande du porteur du 11/12/2026).
 *
 * - Même compte client : le salarié change simplement d'établissement à partir de la date choisie (contrats et historique
 *   inchangés ; son accès d'équipe, ses saisies, acomptes et primes suivent ; les shifts déjà posés à partir de cette date dans l'ancien établissement sont signalés, jamais déplacés).
 * - Autre compte client du même groupe (autre employeur) : la fiche est recopiée dans le compte d'arrivée avec un nouveau
 *   contrat aux mêmes conditions à partir de la date choisie (DPAE à faire par le nouvel employeur, aucun envoi) ; le contrat
 *   d'origine se termine la veille, motif « Mutation dans le groupe ». Le compte de l'application salarié n'est pas recopié.
 *
 * Droits : « team.manage » dans le compte de départ ET dans le compte d'arrivée, avec accès aux deux établissements (le
 * gérant du groupe les a). NIR et IBAN ne suivent que si la personne a « team.sensitive » des deux côtés.
 * Traverse volontairement deux organisations : exécuté sans isolation (ADR-180), chaque lecture filtrée par organization_id.
 */
import { and, desc, eq, gte, isNull, lte, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import {
  assertPermission,
  effectivePermissions,
  hasPermission,
  type AccessContext,
  type Role,
} from "@/lib/auth/permissions";
import { isEmployeeRole } from "@/lib/team/access-parts";
import { moveDeductions } from "@/lib/services/team/payroll-deductions";
import { addDays } from "@/lib/finance";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertEmployeePeriodOpen } from "@/lib/services/finance/period-guard";
import { TeamError, endContract } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { isCalendarDay } from "@/lib/format/date-heure";

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ")
  .refine(isCalendarDay, "Date au format AAAA-MM-JJ");

export type TransferTarget = {
  id: string;
  name: string;
  organizationId: string;
  organizationName: string;
  sameAccount: boolean;
};
export type TransferResult =
  | {
      mode: "meme_compte";
      employeeId: string;
      futureShifts: number;
      /** Accès du salarié à ALTAIR : `suivi` = il passe au nouvel établissement, `a_verifier` = laissé tel quel, `aucun` = rien à changer. */
      access: "suivi" | "a_verifier" | "aucun";
    }
  | { mode: "autre_compte"; employeeId: string; organizationId: string; sensitiveCopied: boolean };

/** Établissements des groupes qui contiennent `establishmentId` (lui excepté). */
async function groupSiblings(dbx: DB, establishmentId: string) {
  const ge = schema.establishmentGroupEstablishments;
  return dbx
    .selectDistinct({
      id: schema.establishments.id,
      name: schema.establishments.name,
      organizationId: schema.organizations.id,
      organizationName: schema.organizations.name,
    })
    .from(ge)
    .innerJoin(schema.establishments, eq(schema.establishments.id, ge.establishmentId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .where(
      and(
        sql`${ge.groupId} IN (SELECT group_id FROM establishment_group_establishments WHERE establishment_id = ${establishmentId})`,
        sql`${ge.establishmentId} <> ${establishmentId}`,
        isNull(schema.organizations.deletedAt),
        isNull(schema.organizations.suspendedAt),
      ),
    );
}

async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/** Établissements vers lesquels la personne connectée peut transférer ce salarié (groupes de son établissement, droits des deux côtés). */
async function transferTargetsUnscoped(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
): Promise<TransferTarget[]> {
  if (!hasPermission(ctx, "team.manage")) return [];
  const e = await loadEmployee(ctx, employeeId, dbx);
  const out: TransferTarget[] = [];
  const ctxBy = new Map<string, AccessContext | null>();
  for (const t of await groupSiblings(dbx, e.establishmentId)) {
    if (!ctxBy.has(t.organizationId))
      ctxBy.set(
        t.organizationId,
        t.organizationId === ctx.organizationId
          ? ctx
          : ctx.userId
            ? await loadAccessContext(ctx.userId, t.organizationId, dbx)
            : null,
      );
    const tc = ctxBy.get(t.organizationId);
    if (!tc || !hasPermission(tc, "team.manage")) continue;
    if (tc.establishmentIds !== null && !tc.establishmentIds.includes(t.id)) continue;
    out.push({ ...t, sameAccount: t.organizationId === ctx.organizationId });
  }
  return out.sort(
    (a, b) =>
      Number(b.sameAccount) - Number(a.sameAccount) ||
      a.organizationName.localeCompare(b.organizationName, "fr") ||
      a.name.localeCompare(b.name, "fr"),
  );
}

/**
 * L'accès d'un salarié est limité à son établissement : sans ce suivi, « Mon espace » lui était refusé après la mutation
 * (C02-033). Seuls les accès d'équipe (employé, cuisine, RH) suivent, et seulement si la personne qui transfère a
 * elle-même ces droits. L'accès d'un responsable ne change jamais tout seul : il est signalé.
 */
async function moveAccess(
  tx: Pick<DB, "select" | "insert" | "delete">,
  ctx: AccessContext,
  userId: string | null,
  from: string,
  to: string,
): Promise<"suivi" | "a_verifier" | "aucun"> {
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

async function transferEmployeeUnscoped(
  ctx: AccessContext,
  employeeId: string,
  input: { targetEstablishmentId: string; date: string },
  dbx: DB = defaultDb,
): Promise<TransferResult> {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  if (e.archivedAt) throw new TeamError("Ce salarié est sorti des effectifs : réintégrez-le d'abord.");
  const d = isoDate.safeParse(input.date);
  if (!d.success) throw new TeamError("Date du transfert obligatoire.");
  const date = d.data;
  const target = (await transferTargetsUnscoped(ctx, employeeId, dbx)).find(
    (t) => t.id === input.targetEstablishmentId,
  );
  if (!target)
    throw new TeamError(
      "Cet établissement ne fait pas partie d'un groupe de son établissement, ou vous n'y avez pas accès.",
    );

  if (target.sameAccount) {
    // Le rattachement change tout de suite (Planning, Équipe et Pointeuse lisent l'établissement courant) : une date à
    // venir n'est pas acceptée, la mutation se fait le jour du changement (audit ChatGPT PEO-22, v0.563).
    if (date > todayParis())
      throw new TeamError(
        "Entre deux établissements du même compte, la mutation prend effet tout de suite : faites-la le jour du changement.",
      );
    const [{ n }] = (await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.employeeId, e.id),
          eq(schema.shifts.establishmentId, e.establishmentId),
          gte(schema.shifts.date, date),
        ),
      )) as [{ n: number }];
    const access = await dbx.transaction(async (tx) => {
      const followed = await moveAccess(tx, ctx, e.userId, e.establishmentId, target.id);
      const deductions = await moveDeductions(tx, {
        organizationId: ctx.organizationId,
        employeeId: e.id,
        from: e.establishmentId,
        to: target.id,
        month: date.slice(0, 7),
      });
      const B = schema.payrollBonuses;
      const bonuses = await tx
        .update(B)
        .set({ establishmentId: target.id })
        .where(
          and(
            eq(B.organizationId, ctx.organizationId),
            eq(B.employeeId, e.id),
            eq(B.establishmentId, e.establishmentId),
            gte(B.date, date),
          ),
        )
        .returning({ id: B.id });
      await tx
        .update(schema.employees)
        .set({ establishmentId: target.id, updatedAt: new Date() })
        .where(eq(schema.employees.id, e.id));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "employee.transfer",
        entityType: "employee",
        entityId: e.id,
        establishmentId: target.id,
        before: { establishmentId: e.establishmentId },
        after: { establishmentId: target.id, date, access: followed, deductions, bonuses: bonuses.length },
      });
      return followed;
    });
    return { mode: "meme_compte", employeeId: e.id, futureShifts: n, access };
  }

  // Autre compte client : nouvel employeur. Contrat en cours à la veille du transfert, recopié à partir de la date.
  const C = schema.employeeContracts;
  const eve = addDays(date, -1);
  const [contract] = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.employeeId, e.id),
        lte(C.startDate, eve),
        or(isNull(C.endDate), gte(C.endDate, date)),
      ),
    )
    .orderBy(desc(C.startDate))
    .limit(1);
  if (!contract)
    throw new TeamError(
      "Aucun contrat ne court jusqu'à cette date : choisissez une date pendant son contrat (au plus tôt le lendemain de son début).",
    );
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    e.id,
    { from: date, to: contract.endDate ?? "9999-12-31" },
    [e.establishmentId],
    (m) => new TeamError(m),
  );
  const tctx = (await loadAccessContext(ctx.userId!, target.organizationId, dbx))!;
  const sensitive = hasPermission(ctx, "team.sensitive") && hasPermission(tctx, "team.sensitive");
  return dbx.transaction(async (tx) => {
    const t = tx;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"employees:" + target.organizationId}))`);
    const [m] = await tx
      .select({ n: max(schema.employees.registryNumber) })
      .from(schema.employees)
      .where(eq(schema.employees.organizationId, target.organizationId));
    const {
      id: _id,
      organizationId: _o,
      establishmentId: _e,
      registryNumber: _r,
      userId: _u,
      managerId: _m,
      archivedAt: _a,
      updatedAt: _up,
      createdAt: _c,
      notes: _n,
      planningHidden: _p,
      ...identity
    } = e;
    const [copy] = await tx
      .insert(schema.employees)
      .values({
        ...identity,
        organizationId: target.organizationId,
        establishmentId: target.id,
        registryNumber: (m?.n ?? 0) + 1,
        ...(sensitive
          ? {}
          : {
              socialSecurityEnc: null,
              ibanEnc: null,
              bic: null,
              accountHolder: null,
              workPermits: [],
              workPermitType: null,
              workPermitNumber: null,
              workPermitExpiry: null,
              medicalVisitDate: null,
              medicalVisitNextDue: null,
            }),
      })
      .returning({ id: schema.employees.id });
    const {
      id: _cid,
      organizationId: _co,
      employeeId: _ce,
      amendsId: _am,
      startDate: _sd,
      trialEndDate: _tr,
      endReason: _er,
      hireTime: _ht,
      dpaeStatus: _ds,
      dpaeDeclaredOn: _dd,
      dpaeReference: _dr,
      dpaeNote: _dn,
      createdBy: _cb,
      updatedAt: _cu,
      createdAt: _cc,
      ...terms
    } = contract;
    const [nc] = await tx
      .insert(C)
      .values({
        ...terms,
        organizationId: target.organizationId,
        employeeId: copy!.id,
        startDate: date,
        createdBy: ctx.userId!,
      })
      .returning({ id: C.id });
    await writeAudit(tx, {
      organizationId: target.organizationId,
      userId: ctx.userId,
      action: "employee.transfer_in",
      entityType: "employee",
      entityId: copy!.id,
      establishmentId: target.id,
      after: {
        fromOrganizationId: ctx.organizationId,
        fromEmployeeId: e.id,
        contractId: nc!.id,
        date,
        sensitiveCopied: sensitive,
      },
    });
    // Contrat d'origine terminé la veille (sortie des effectifs le moment venu, comme une fin de contrat ordinaire).
    await endContract(ctx, contract.id, { endDate: eve, endReason: "mutation_groupe" }, t);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.transfer_out",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      after: { toOrganizationId: target.organizationId, toEstablishmentId: target.id, toEmployeeId: copy!.id, date },
    });
    return {
      mode: "autre_compte" as const,
      employeeId: copy!.id,
      organizationId: target.organizationId,
      sensitiveCopied: sensitive,
    };
  });
}

/** Sans isolation (ADR-180) : le groupe traverse volontairement plusieurs comptes clients ; droits relus des deux côtés. */
export const transferTargets = (...a: Parameters<typeof transferTargetsUnscoped>) =>
  withoutTenant(() => transferTargetsUnscoped(...a));
export const transferEmployee = (...a: Parameters<typeof transferEmployeeUnscoped>) =>
  withoutTenant(() => transferEmployeeUnscoped(...a));
