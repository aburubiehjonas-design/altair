import { and, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  computeServerProductivity,
  normalizeLabelKey,
  resolveServerLinks,
  type Period,
  type WorkedDay,
} from "@/lib/finance";
import { listSales } from "@/lib/services/finance/sales";
import { toLine } from "@/lib/services/finance/sales-detail";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { getOrganization } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";
import { lastSalesImport } from "@/lib/services/steering/reporting";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

/**
 * Serveurs de caisse reliés aux salariés (FIN-SALES-010) : CA par heure travaillée et classement. Lecture : « sales.view »
 * et « team.view » (donnée personnelle de salarié, K-114). Association : « team.manage », auditée. Les heures viennent du
 * module Équipe (validées, pointées, sinon planning publié) via `payrollCostInputs`, sans aucune saisie supplémentaire.
 */
export class ServerLinkError extends DomainError {}

async function guard(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  assertPermission(ctx, "sales.view");
  assertPermission(ctx, "team.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
}

async function employeesOf(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const E = schema.employees;
  const rows = await dbx
    .select({
      id: E.id,
      establishmentId: E.establishmentId,
      firstName: E.firstName,
      lastName: E.lastName,
      birthName: E.birthName,
      archivedAt: E.archivedAt,
    })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.establishmentId, establishmentIds)));
  return rows.map((e) => ({
    id: e.id,
    establishmentId: e.establishmentId,
    firstName: e.firstName,
    lastName: e.lastName || e.birthName,
    archived: !!e.archivedAt,
  }));
}

export async function getServerProductivity(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  await guard(ctx, establishmentIds, dbx);
  if (!establishmentIds.length) return { rows: [], employees: [], isDemo: false };
  const L = schema.salesServerLinks;
  const [org, sales, stored, employees, payroll, lastSyncAt] = await Promise.all([
    getOrganization(ctx, dbx),
    listSales(ctx, establishmentIds, period, dbx),
    dbx
      .select()
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.establishmentId, establishmentIds))),
    employeesOf(ctx, establishmentIds, dbx),
    payrollCostInputs(ctx, establishmentIds, period, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
  ]);
  const lines = sales.map(toLine);
  const servers = new Map<string, { establishmentId: string; label: string }>();
  for (const l of lines) {
    const label = l.serverName?.trim();
    if (!label) continue;
    const k = `${l.establishmentId}|${normalizeLabelKey(label)}`;
    if (!servers.has(k)) servers.set(k, { establishmentId: l.establishmentId, label });
  }
  const links = resolveServerLinks([...servers.values()], stored, employees);
  const days: WorkedDay[] = payroll.days.map((d) => ({
    establishmentId: d.establishmentId,
    employeeId: d.employeeId,
    date: d.date,
    minutes: d.minutes,
    method: d.method,
  }));
  const rows = computeServerProductivity({ period, lines, links, days, lastSyncAt, isDemo: org?.isDemo ?? false });
  const names = Object.fromEntries(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`.trim()]));
  return {
    rows: rows.map((r) => ({ ...r, employeeName: r.employeeId ? (names[r.employeeId] ?? null) : null })),
    employees: employees.filter((e) => !e.archived),
    isDemo: org?.isDemo ?? false,
  };
}

/**
 * Serveurs reliés et minutes travaillées, SANS charger les lignes de vente (challenges, TEC-001) : mêmes règles
 * d'association et d'heures que `getServerProductivity` (minutes null si le serveur n'est relié à personne ou sans heure).
 */
export async function serverHours(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  servers: readonly { establishmentId: string; label: string }[],
  dbx: DB = defaultDb,
) {
  await guard(ctx, establishmentIds, dbx);
  if (!establishmentIds.length || !servers.length) return [];
  const L = schema.salesServerLinks;
  const [stored, employees, payroll] = await Promise.all([
    dbx
      .select()
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.establishmentId, establishmentIds))),
    employeesOf(ctx, establishmentIds, dbx),
    payrollCostInputs(ctx, establishmentIds, period, dbx),
  ]);
  const uniq = new Map<string, { establishmentId: string; label: string }>();
  for (const s of servers) {
    const label = s.label.trim();
    const k = `${s.establishmentId}|${normalizeLabelKey(label)}`;
    if (label && !uniq.has(k)) uniq.set(k, { establishmentId: s.establishmentId, label });
  }
  const names = Object.fromEntries(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`.trim()]));
  return resolveServerLinks([...uniq.values()], stored, employees).map((l) => {
    const minutes = l.employeeId
      ? payroll.days
          .filter(
            (d) =>
              d.employeeId === l.employeeId &&
              d.establishmentId === l.establishmentId &&
              d.date >= period.from &&
              d.date <= period.to,
          )
          .reduce((a, d) => a + d.minutes, 0)
      : 0;
    return {
      establishmentId: l.establishmentId,
      serverKey: l.serverKey,
      label: l.serverLabel,
      employeeId: l.employeeId,
      employeeName: l.employeeId ? (names[l.employeeId] ?? null) : null,
      minutes: minutes > 0 ? minutes : null,
    };
  });
}

/**
 * Enregistre l'association d'un nom de caisse : un salarié de l'établissement, « pas un salarié » (null),
 * ou « auto » pour revenir à l'association automatique (suppression de l'association enregistrée).
 */
export async function setServerLink(
  ctx: AccessContext,
  input: { establishmentId: string; serverLabel: string; employeeId: string | null | "auto" },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  assertPermission(ctx, "sales.view");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const label = input.serverLabel.trim().slice(0, 120);
  const key = normalizeLabelKey(label);
  if (!key) throw new ServerLinkError("Nom de serveur vide.");
  if (input.employeeId && input.employeeId !== "auto") {
    const E = schema.employees;
    const [e] = await dbx
      .select({ id: E.id })
      .from(E)
      .where(
        and(
          eq(E.id, input.employeeId),
          eq(E.organizationId, ctx.organizationId),
          eq(E.establishmentId, input.establishmentId),
        ),
      );
    if (!e) throw new ServerLinkError("Salarié introuvable dans cet établissement.", { code: "introuvable" });
  }
  const L = schema.salesServerLinks;
  const where = and(
    eq(L.organizationId, ctx.organizationId),
    eq(L.establishmentId, input.establishmentId),
    eq(L.serverKey, key),
  );
  await dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(L).where(where);
    if (input.employeeId === "auto") {
      if (!before) return;
      await tx.delete(L).where(where);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "sales.server_unlink",
        entityType: "sales_server_link",
        entityId: before.id,
        before: { serverLabel: before.serverLabel, employeeId: before.employeeId },
      });
      return;
    }
    const [row] = await tx
      .insert(L)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        serverKey: key,
        serverLabel: label,
        employeeId: input.employeeId,
        createdBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [L.establishmentId, L.serverKey],
        set: { employeeId: input.employeeId, serverLabel: label, updatedAt: new Date() },
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.server_link",
      entityType: "sales_server_link",
      entityId: row!.id,
      before: before ? { employeeId: before.employeeId } : null,
      after: { serverLabel: label, employeeId: input.employeeId },
    });
  });
}
