import { pluriel } from "@/lib/format/pluriel";
import { type PgTable, type PgColumn } from "drizzle-orm/pg-core";
import { mapLimit } from "@/lib/db/concurrency";
import { and, count, countDistinct, eq, gt, isNotNull, min, ne, sql, type SQL } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { type ExitOutcome, offboardEmployee } from "@/lib/services/team/employee-exit";
import { loadEmployee, TeamError, today, isUuid } from "@/lib/services/team/team-commun";

/** Shifts encore posés après le dernier jour d'un salarié parti : le planning ne les retire pas tout seul. */
export async function shiftsAfter(tx: Pick<DB, "select">, organizationId: string, employeeId: string, endDate: string) {
  const [left] = await tx
    .select({ count: count(), first: min(schema.shifts.date) })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, organizationId),
        eq(schema.shifts.employeeId, employeeId),
        gt(schema.shifts.date, endDate),
      ),
    );
  return left?.count && left.first ? { count: left.count, first: left.first } : null;
}

/**
 * Jours d'absence encore posés après la fin prévue, hors repos hebdomadaires. Une fois le salarié sorti, ils ne comptent plus ;
 * avant, la préparation de la paie du mois les compte encore (C02-287).
 */
export async function absencesAfter(
  tx: Pick<DB, "select">,
  organizationId: string,
  employeeId: string,
  endDate: string,
) {
  const A = schema.planningAbsences;
  const [left] = await tx
    .select({ count: countDistinct(A.date), first: min(A.date) })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.employeeId, employeeId),
        gt(A.date, endDate),
        ne(A.kind, "repos_hebdo"),
      ),
    );
  return left?.count && left.first ? { count: left.count, first: left.first } : null;
}

/** Dernier jour d'un salarié qui part, ou parti : fin de son dernier contrat ; null si un contrat court sans fin. */
export async function lastDayOf(tx: Pick<DB, "select">, organizationId: string, employeeId: string) {
  const C = schema.employeeContracts;
  const ends = await tx
    .select({ end: C.endDate })
    .from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.employeeId, employeeId)));
  return ends.map((x) => x.end).sort((a, b) => (b ?? "9999").localeCompare(a ?? "9999"))[0] ?? null;
}

/**
 * Même rappel sur la fiche : le message de fin de contrat, lui, disparaît avec la fenêtre (C02-175). Dès que la fin est saisie, sans
 * attendre le départ (tour 186) : c'est avant qu'il faut trouver quelqu'un d'autre.
 */
export async function leftAfterExit(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const E = schema.employees;
  const [e] = await dbx
    .select({ establishmentId: E.establishmentId })
    .from(E)
    .where(and(eq(E.id, employeeId), eq(E.organizationId, ctx.organizationId)));
  if (!e) return null;
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const lastDay = await lastDayOf(dbx, ctx.organizationId, employeeId);
  if (!lastDay) return null;
  const shifts = await shiftsAfter(dbx, ctx.organizationId, employeeId, lastDay);
  const absences = await absencesAfter(dbx, ctx.organizationId, employeeId, lastDay);
  return shifts || absences ? { lastDay, shifts, absences } : null;
}

/** Réintègre un salarié sorti (nouveau contrat à venir) ou le sort des effectifs (accès et code PIN retirés, voir employee-exit.ts). */
export async function setEmployeeArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx): Promise<{ exited: ExitOutcome | null }> => {
    // Un contrat ajouté au même instant est vu : personne ne sort des effectifs avec un contrat en cours (C13-130).
    await unSeulGeste(tx, `contrat:${id}`);
    if (archived) {
      const open = await tx
        .select({ id: schema.employeeContracts.id })
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.employeeId, id),
            sql`coalesce(${schema.employeeContracts.endDate}, '9999-12-31') >= ${today()}`,
          ),
        );
      if (open.length) throw new TeamError("Un contrat est encore en cours : saisissez d'abord sa fin.");
    }
    await tx
      .update(schema.employees)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(schema.employees.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "employee.archive" : "employee.restore",
      entityType: "employee",
      entityId: id,
    });
    // Sortie : accès ALTAIR à cette organisation et code PIN de pointeuse retirés. Une réintégration ne les rend pas d'office.
    return { exited: archived ? await offboardEmployee(tx, ctx, e) : null };
  });
}

/** Masque un salarié du planning (absent longtemps, direction qui n'est pas planifiée…) ou le réaffiche ; il reste dans les effectifs. */
export async function setEmployeePlanningHidden(ctx: AccessContext, id: string, hidden: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employees)
      .set({ planningHidden: hidden, updatedAt: new Date() })
      .where(eq(schema.employees.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: hidden ? "employee.planning_hide" : "employee.planning_show",
      entityType: "employee",
      entityId: id,
    });
  });
}

/**
 * Ce qui empêche de supprimer une fiche : tout ce que la loi impose de conserver (contrat = ligne du registre du personnel,
 * pointages, documents, signatures, demandes RGPD) ou un compte ALTAIR encore relié. Vide = fiche créée par erreur, supprimable.
 */
export async function employeeDeletionBlockers(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  const count = async (t: PgTable & { employeeId: PgColumn }, extra?: SQL) =>
    (
      await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(t)
        .where(and(eq(t.employeeId, id), extra))
    )[0]!.n;
  // ARC-18 (v0.622) : ces lignes partiraient en cascade avec la fiche ; elles comptent pour la paie ou le planning publié.
  const S = schema.shifts;
  const W = schema.planningWeeks;
  const publishedShifts = async () =>
    (
      await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(S)
        .innerJoin(
          W,
          and(
            eq(W.organizationId, S.organizationId),
            eq(W.establishmentId, S.establishmentId),
            sql`${S.date} >= ${W.weekStart} AND ${S.date} < ${W.weekStart} + 7`,
            isNotNull(W.publishedAt),
          ),
        )
        .where(and(eq(S.organizationId, ctx.organizationId), eq(S.employeeId, id)))
    )[0]!.n;
  const paie = (n: number) => `${pluriel(n, "prime ou retenue", "primes ou retenues")} de paie`;
  const compteurs = (n: number) => `${pluriel(n, "ajustement")} de compteur (congés, heures)`;
  const transport = (n: number) => `${pluriel(n, "justificatif ou forfait", "justificatifs ou forfaits")} de transport`;
  // Chaque table reliée à la fiche est ici, ou dans la liste « part avec la fiche » de suppression-salarie-arc18.test.ts.
  const checks: { count: () => Promise<number>; label: (n: number) => string }[] = [
    { count: () => count(schema.employeeContracts), label: (n) => `${pluriel(n, "contrat")} (registre du personnel)` },
    // Audit RH v0.630 : un shift validé (heures réellement faites) est une donnée de paie : il ne part jamais avec la fiche.
    { count: () => count(S, isNotNull(S.validatedAt)), label: (n) => `${pluriel(n, "shift validé")} (heures faites)` },
    { count: () => count(schema.clockEvents), label: (n) => pluriel(n, "pointage") },
    { count: () => count(schema.employeeFiles), label: (n) => pluriel(n, "document") },
    { count: () => count(schema.signatureRequests), label: (n) => pluriel(n, "signature électronique") },
    { count: () => count(schema.privacyRequests), label: (n) => `${pluriel(n, "demande")} RGPD` },
    { count: publishedShifts, label: (n) => `${pluriel(n, "shift")} d'un planning publié` },
    {
      count: async () => (await count(schema.payrollBonuses)) + (await count(schema.payrollDeductions)),
      label: paie,
    },
    {
      count: async () => (await count(schema.leaveAdjustments)) + (await count(schema.hourBankAdjustments)),
      label: compteurs,
    },
    { count: () => count(schema.planningSignatures), label: (n) => `${pluriel(n, "signature")} de planning` },
    // C12-022 : ces preuves disparaissaient sans un mot avec la fiche (et un repas pris faisait échouer la suppression).
    // C12-037 : sans cela, l'accident restait au registre sans son salarié.
    {
      count: () => count(schema.accidentRecords),
      label: (n) => `${pluriel(n, "accident", "accidents")} du travail au registre`,
    },
    {
      count: () => count(schema.registerEntries),
      label: (n) => `${pluriel(n, "ligne")} au registre (équipement de protection remis)`,
    },
    { count: () => count(schema.staffMeals), label: (n) => `${pluriel(n, "repas", "repas")} du personnel` },
    {
      count: () => count(schema.hygieneRuleSignatures),
      label: (n) => `${pluriel(n, "signature")} des règles d'hygiène`,
    },
    { count: () => count(schema.employeeTrainings), label: (n) => pluriel(n, "formation") },
    { count: () => count(schema.employeeReviews), label: (n) => pluriel(n, "entretien") },
    { count: () => count(schema.absenceRequests), label: (n) => `${pluriel(n, "demande")} d'absence` },
    {
      count: () => count(schema.employeeHealthCoverages),
      label: (n) => `${pluriel(n, "choix", "choix")} de mutuelle`,
    },
    {
      count: async () =>
        (await count(schema.employeeTransportPasses)) + (await count(schema.employeeTransportAllowances)),
      label: transport,
    },
  ];
  const found = await mapLimit(dbx, checks, 6, (c) => c.count());
  const out = checks.flatMap((c, i) => (found[i] ? [c.label(found[i])] : []));
  if (e.userId) out.push("un accès ALTAIR relié (retirez-le d'abord)");
  return out;
}

/** Supprime définitivement une fiche créée par erreur (shifts de brouillon et absences planifiés partent avec elle). Sinon : sortie des effectifs. */
export async function deleteEmployee(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await dbx.transaction(async (tx) => {
    // Fiche tenue avant de compter (C12-022) : un pointage ou un contrat ajouté au même instant attend, au lieu de partir avec elle.
    const E = schema.employees;
    const mine = and(eq(E.id, id), eq(E.organizationId, ctx.organizationId));
    if (isUuid(id)) await tx.select({ id: E.id }).from(E).where(mine).for("update");
    const blockers = await employeeDeletionBlockers(ctx, id, tx);
    if (blockers.length)
      throw new TeamError(
        `Suppression impossible : ${blockers.join(", ")}. Sortez plutôt le salarié des effectifs : sa fiche est conservée comme la loi l'exige.`,
      );
    const e = (await loadEmployee(ctx, id, tx))!;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.delete",
      entityType: "employee",
      entityId: id,
      before: { registryNumber: e.registryNumber, team: e.team, establishmentId: e.establishmentId },
    });
    await tx.delete(E).where(mine);
  });
}
