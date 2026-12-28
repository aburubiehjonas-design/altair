/** RH › À faire : salariés, contrats, absences et documents lus en base. */
import { rangerParNom } from "@/lib/format/ordre";
import { and, eq, gte, inArray, isNotNull, lte, or } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { addDays } from "@/lib/team/planning";
import { type LeaveUnit } from "@/lib/team/leave";
import { hourBankEnabled } from "@/lib/services/team/hour-bank";
import { HIRE_WATCH_DAYS, type Contract } from "@/lib/services/team/rh-suivi-salarie";

/**
 * Équipe de l'établissement. `during` : ajoute les salariés partis depuis, s'ils étaient sous contrat pendant cette période :
 * leurs absences et leurs congés d'un mois passé disparaissaient de RH alors que la paie du mois les garde (C02-188).
 */
export async function baseData(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
  during?: { from: string; to: string },
) {
  const all = (
    await dbx
      .select()
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.establishmentId, establishmentId),
        ),
      )
      // Sans ordre, deux alertes de même gravité changeaient de place d'une ouverture à l'autre.
      .orderBy(schema.employees.lastName, schema.employees.firstName, schema.employees.id)
      .then((l) =>
        rangerParNom(
          l,
          (x) => x.lastName,
          (x) => x.firstName,
        ),
      )
  ).filter((e) => during || !e.archivedAt);
  const allIds = all.map((e) => e.id);
  const allContracts = allIds.length
    ? await dbx
        .select()
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.organizationId, ctx.organizationId),
            inArray(schema.employeeContracts.employeeId, allIds),
          ),
        )
    : [];
  const there = new Set(
    during &&
      allContracts
        .filter((c) => c.startDate <= during.to && (!c.endDate || c.endDate >= during.from))
        .map((c) => c.employeeId),
  );
  const emps = all.filter((e) => !e.archivedAt || there.has(e.id));
  const ids = emps.map((e) => e.id);
  const kept = new Set(ids);
  return { emps, ids, contracts: allContracts.filter((c) => kept.has(c.employeeId)) };
}

/** Contrats des salariés archivés qui commencent ou finissent dans la période : une sortie se compte même fiche rangée. */
export async function archivedContracts(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB,
): Promise<Contract[]> {
  const C = schema.employeeContracts,
    E = schema.employees;
  const touched = dbx
    .select({ id: C.employeeId })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        or(and(gte(C.startDate, from), lte(C.startDate, to)), and(gte(C.endDate, from), lte(C.endDate, to))),
      ),
    );
  const rows = await dbx
    .select({ c: C })
    .from(C)
    .innerJoin(E, eq(E.id, C.employeeId))
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        isNotNull(E.archivedAt),
        inArray(C.employeeId, touched),
      ),
    );
  return rows.map((r) => r.c);
}

export async function leaveUnit(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<LeaveUnit> {
  const [r] = await dbx
    .select({ u: schema.leaveSettings.cpUnit })
    .from(schema.leaveSettings)
    .where(
      and(
        eq(schema.leaveSettings.organizationId, ctx.organizationId),
        eq(schema.leaveSettings.establishmentId, establishmentId),
      ),
    );
  return (r?.u as LeaveUnit | undefined) ?? "ouvrables";
}

/** Absences, compteurs, entretiens, signatures et services de la semaine, pour « À faire ». */
export async function watchReads(ctx: AccessContext, establishmentId: string, ids: string[], monday: string, dbx: DB) {
  const read = () =>
    allFor(dbx, [
      () =>
        dbx
          .select({
            employeeId: schema.planningAbsences.employeeId,
            date: schema.planningAbsences.date,
            kind: schema.planningAbsences.kind,
            part: schema.planningAbsences.part,
          })
          .from(schema.planningAbsences)
          .where(
            and(
              eq(schema.planningAbsences.organizationId, ctx.organizationId),
              inArray(schema.planningAbsences.employeeId, ids),
            ),
          ),
      () =>
        dbx
          .select()
          .from(schema.leaveAdjustments)
          .where(
            and(
              eq(schema.leaveAdjustments.organizationId, ctx.organizationId),
              inArray(schema.leaveAdjustments.employeeId, ids),
            ),
          ),
      () =>
        dbx
          .select({ employeeId: schema.signatureRequests.employeeId })
          .from(schema.signatureRequests)
          .where(
            and(
              eq(schema.signatureRequests.organizationId, ctx.organizationId),
              inArray(schema.signatureRequests.employeeId, ids),
              eq(schema.signatureRequests.status, "en_attente"),
            ),
          ),
      () =>
        dbx
          .select()
          .from(schema.shifts)
          .where(
            and(
              eq(schema.shifts.organizationId, ctx.organizationId),
              inArray(schema.shifts.employeeId, ids),
              expectedShift(),
              gte(schema.shifts.date, monday),
              lte(schema.shifts.date, addDays(monday, 6)),
            ),
          ),
      () => leaveUnit(ctx, establishmentId, dbx),
      () => hourBankEnabled(ctx, establishmentId, dbx),
    ] as const);
  const none: Awaited<ReturnType<typeof read>> = [[], [], [], [], "ouvrables", false];
  return ids.length ? read() : none;
}

/** CDD à remettre au salarié dans les 2 jours ouvrables (L1242-13). L'apprentissage a son propre formulaire. */
const HANDED_KINDS: ReadonlySet<string> = new Set(["cdd", "saisonnier", "extra"]);
/** Au-delà d'un mois, le contrat est sans doute rangé ailleurs : ALTAIR ne le redemande plus. */
const HANDED_WATCH_DAYS = 30;

/** Salariés dont le contrat commencé ces 30 jours a été envoyé, signé ou déposé (fichier rangé depuis un mois avant). */
export async function handedContracts(ctx: AccessContext, contracts: readonly Contract[], today: string, dbx: DB) {
  const recent = contracts.filter(
    (c) =>
      !c.amendsId &&
      HANDED_KINDS.has(c.kind) &&
      c.startDate <= today &&
      c.startDate >= addDays(today, -HANDED_WATCH_DAYS),
  );
  if (!recent.length) return { recent, handed: new Set<string>() };
  const S = schema.signatureRequests,
    F = schema.employeeFiles;
  const [sent, files] = await allFor(dbx, [
    () =>
      dbx
        .select({ id: S.contractId })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            eq(S.kind, "contrat"),
            inArray(S.status, ["en_attente", "signe"]),
            inArray(
              S.contractId,
              recent.map((c) => c.id),
            ),
          ),
        ),
    () =>
      dbx
        .select({ employeeId: F.employeeId, at: F.createdAt, signedFor: S.contractId })
        .from(F)
        .leftJoin(S, eq(S.fileId, F.id))
        .where(
          and(
            eq(F.organizationId, ctx.organizationId),
            eq(F.category, "contrat"),
            inArray(
              F.employeeId,
              recent.map((c) => c.employeeId),
            ),
          ),
        ),
  ] as const);
  const signed = new Set(sent.map((x) => x.id));
  return {
    recent,
    handed: new Set(
      recent
        .filter(
          (c) =>
            signed.has(c.id) ||
            files.some(
              (f) =>
                f.employeeId === c.employeeId &&
                !f.signedFor &&
                f.at.toISOString().slice(0, 10) >= addDays(c.startDate, -HIRE_WATCH_DAYS),
            ),
        )
        .map((c) => c.id),
    ),
  };
}
