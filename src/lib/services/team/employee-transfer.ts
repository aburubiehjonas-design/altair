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
import { anneeInvraisemblable } from "@/lib/team/date-plausible";
import { and, desc, eq, gte, isNull, lte, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { moveEmployee, type MovedAccess } from "@/lib/services/team/employee-move";
import { tellTransferred } from "@/lib/services/team/mutation-alertes";
import { addDays } from "@/lib/finance";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertEmployeePeriodOpen } from "@/lib/services/finance/period-guard";
import { TeamError } from "@/lib/services/team/team-commun";
import { endContract } from "@/lib/services/team/team-contrats";
import { todayParis } from "@/lib/web/scope";
import { isCalendarDay } from "@/lib/format/date-heure";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");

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
      access: MovedAccess;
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

const ALREADY_MOVED = "Ce transfert vient d'être fait, ou son contrat a changé : rechargez la page.";

/** Tient la fiche du salarié et vérifie qu'il est toujours dans l'établissement lu : deux transferts passent l'un après l'autre. */
async function assertStillThere(tx: Tx, e: { id: string; establishmentId: string }) {
  const E = schema.employees;
  const [row] = await tx
    .select({ id: E.id })
    .from(E)
    .where(and(eq(E.id, e.id), eq(E.establishmentId, e.establishmentId), isNull(E.archivedAt)))
    .for("no key update");
  if (!row) throw new TeamError(ALREADY_MOVED);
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
      await assertStillThere(tx, e);
      const followed = await moveEmployee(tx, ctx, e, target.id, date, (m) => new TeamError(m));
      await tx
        .update(schema.employees)
        .set({ establishmentId: target.id, updatedAt: new Date() })
        .where(eq(schema.employees.id, e.id));
      return followed;
    });
    return { mode: "meme_compte", employeeId: e.id, futureShifts: n, access };
  }

  const annee = anneeInvraisemblable(date, { avant: 5, apres: 1 });
  if (annee) throw new TeamError(annee);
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
        or(isNull(C.endDate), gte(C.endDate, eve)),
      ),
    )
    .orderBy(desc(C.startDate))
    .limit(1);
  // Contrat déjà arrêté par un transfert : le refaire à une autre date créait une deuxième fiche (C12-073).
  const [already] = await dbx
    .select({ endDate: C.endDate })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.employeeId, e.id),
        eq(C.endReason, "mutation_groupe"),
        gte(C.endDate, eve),
      ),
    )
    .limit(1);
  if (already?.endDate)
    throw new TeamError(
      `Le transfert de ce salarié est déjà fait, au ${addDays(already.endDate, 1).split("-").reverse().join("/")}. Pour changer la date, corrigez ses contrats des deux côtés.`,
    );
  // Avenants déjà prévus, retour d'un avenant temporaire compris : ils suivent chez le nouvel employeur (C02-346).
  const planned: (typeof C.$inferSelect)[] = [];
  for (const own = await dbx.select().from(C).where(eq(C.employeeId, e.id)); planned.length < 100;) {
    const next = own.find((x) => x.amendsId === (planned.at(-1) ?? contract)?.id);
    if (!next) break;
    planned.push(next);
  }
  // Contrat fini la veille : seul l'avenant qui prend la suite ce jour-là continue ailleurs.
  const copied = contract?.endDate === eve ? planned : contract ? [contract, ...planned] : [];
  if (!contract || !copied.length)
    throw new TeamError(
      "Aucun contrat ne court jusqu'à cette date : choisissez une date pendant son contrat (au plus tôt le lendemain de son début).",
    );
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    e.id,
    { from: date, to: (planned.at(-1) ?? contract).endDate ?? "9999-12-31" },
    [e.establishmentId],
    (m) => new TeamError(m),
  );
  const tctx = (await loadAccessContext(ctx.userId!, target.organizationId, dbx))!;
  const sensitive = hasPermission(ctx, "team.sensitive") && hasPermission(tctx, "team.sensitive");
  return dbx.transaction(async (tx) => {
    const t = tx;
    await assertStillThere(tx, e);
    // Contrat relu sous verrou : la même demande envoyée deux fois créait deux fiches chez le nouvel employeur (C12-066).
    const [same] = await tx
      .select({ id: C.id })
      .from(C)
      .where(
        and(
          eq(C.id, contract.id),
          sql`${C.endDate} is not distinct from ${contract.endDate}`,
          sql`${C.endReason} is not distinct from ${contract.endReason}`,
        ),
      )
      .for("no key update");
    if (!same) throw new TeamError(ALREADY_MOVED);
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
    let nc: { id: string } | undefined;
    let previous: { id: string } | undefined;
    for (const [n, version] of copied.entries()) {
      const {
        id: _cid,
        organizationId: _co,
        employeeId: _ce,
        amendsId: _am,
        startDate,
        trialEndDate: _tr,
        endReason,
        hireTime: _ht,
        dpaeStatus: _ds,
        dpaeDeclaredOn: _dd,
        dpaeReference: _dr,
        dpaeNote: _dn,
        createdBy: _cb,
        updatedAt: _cu,
        createdAt: _cc,
        ...terms
      } = version;
      const [row]: { id: string }[] = await tx
        .insert(C)
        .values({
          ...terms,
          organizationId: target.organizationId,
          employeeId: copy!.id,
          startDate: n ? startDate : date,
          amendsId: previous?.id ?? null,
          // Départ déjà prévu : sa date suit, son motif aussi (C02-350).
          endReason: n < copied.length - 1 ? "avenant" : endReason === "avenant" ? null : endReason,
          createdBy: ctx.userId!,
        })
        .returning({ id: C.id });
      nc ??= row;
      previous = row;
    }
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
    await endContract(ctx, contract.id, { endDate: eve, endReason: "mutation_groupe", moved: true }, t);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.transfer_out",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      after: { toOrganizationId: target.organizationId, toEstablishmentId: target.id, toEmployeeId: copy!.id, date },
    });
    await tellTransferred(
      tx,
      ctx,
      e,
      {
        organizationId: target.organizationId,
        establishmentId: target.id,
        establishmentName: target.name,
        employeeId: copy!.id,
      },
      date,
    );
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
