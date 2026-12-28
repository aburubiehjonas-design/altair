import { and, eq, exists, inArray, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  computeServerProductivity,
  normalizeLabelKey,
  resolveServerLinks,
  type Period,
  type WorkedDay,
} from "@/lib/finance";
import { listSales, salesPrint } from "@/lib/services/finance/sales";
import { toLine } from "@/lib/services/finance/sales-detail";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { getOrganization } from "@/lib/services/account/structure";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { lastSalesImport } from "@/lib/services/steering/reporting-commun";
import { CalculsGardes } from "@/lib/cache/memes-entrees";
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

/**
 * Salariés de ces restaurants, et ceux qui y ont travaillé pendant la période sans y être rattachés (prêtés, ou transférés
 * depuis) : ils comptent pour le restaurant où ils ont servi (C02-109).
 */
async function employeesOf(
  ctx: AccessContext,
  establishmentIds: string[],
  worked: readonly { establishmentId: string; employeeId: string }[],
  dbx: DB,
) {
  const E = schema.employees;
  const ids = [...new Set(worked.map((w) => w.employeeId))];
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
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        or(inArray(E.establishmentId, establishmentIds), ids.length ? inArray(E.id, ids) : undefined),
      ),
    );
  const placesOf = new Map<string, Set<string>>();
  for (const w of worked) placesOf.set(w.employeeId, (placesOf.get(w.employeeId) ?? new Set()).add(w.establishmentId));
  const all = rows.flatMap((e) =>
    [
      ...new Set([
        ...(establishmentIds.includes(e.establishmentId) ? [e.establishmentId] : []),
        ...(placesOf.get(e.id) ?? []),
      ]),
    ].map((establishmentId) => ({ ...e, establishmentId })),
  );
  return all.map((e) => ({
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
  const [org, stored, payroll, lastSyncAt] = await Promise.all([
    getOrganization(ctx, dbx),
    dbx
      .select()
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.establishmentId, establishmentIds))),
    payrollCostInputs(ctx, establishmentIds, period, dbx),
    lastSalesImport(ctx, establishmentIds, dbx),
  ]);
  const employees = await employeesOf(
    ctx,
    establishmentIds,
    [
      ...payroll.days,
      ...stored.flatMap((l) =>
        l.employeeId ? [{ establishmentId: l.establishmentId, employeeId: l.employeeId }] : [],
      ),
    ],
    dbx,
  );
  const isDemo = org?.isDemo ?? false;
  const load = () =>
    productivityRows(ctx, establishmentIds, period, { stored, payroll, employees, lastSyncAt, isDemo }, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : calcul direct.
  const rows =
    dbx !== defaultDb
      ? await load()
      : await KEPT_ROWS.lireLong(
          payroll,
          JSON.stringify([
            new Date().toISOString().slice(0, 13),
            ctx.organizationId,
            establishmentIds,
            period.from,
            period.to,
            stored,
            employees,
            lastSyncAt,
            isDemo,
            await salesPrint(ctx, establishmentIds, period, dbx),
          ]),
          load,
        );
  const names = Object.fromEntries(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`.trim()]));
  return {
    rows: rows.map((r) => ({ ...r, employeeName: r.employeeId ? (names[r.employeeId] ?? null) : null })),
    employees: employees.filter((e) => !e.archived),
    isDemo,
  };
}

/**
 * Tableau des serveurs, gardé avec les heures lues (`payrollCostInputs`, un autre objet dès qu'une heure change) tant que
 * ventes, associations et salariés sont les mêmes (C10-136) : chaque ouverture relisait toutes les lignes de caisse.
 * L'heure est dans la clé : « Calculé le » a une heure au plus.
 */
const KEPT_ROWS = new CalculsGardes<ReturnType<typeof computeServerProductivity>>(12);

async function productivityRows(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  {
    stored,
    payroll,
    employees,
    lastSyncAt,
    isDemo,
  }: {
    stored: (typeof schema.salesServerLinks.$inferSelect)[];
    payroll: Awaited<ReturnType<typeof payrollCostInputs>>;
    employees: Awaited<ReturnType<typeof employeesOf>>;
    lastSyncAt: Awaited<ReturnType<typeof lastSalesImport>>;
    isDemo: boolean;
  },
  dbx: DB,
) {
  const lines = (await listSales(ctx, establishmentIds, period, dbx)).map(toLine);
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
  return computeServerProductivity({ period, lines, links, days, lastSyncAt, isDemo });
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
  if (input.employeeId !== null && input.employeeId !== "auto" && !isUuid(input.employeeId))
    throw new ServerLinkError("Salarié introuvable.", { code: "introuvable" });
  if (input.employeeId && input.employeeId !== "auto") {
    const E = schema.employees,
      S = schema.shifts,
      C = schema.clockEvents;
    // Prêté ou transféré : accepté s'il a un service ou un pointage dans ce restaurant.
    const servedHere = (T: typeof S | typeof C) =>
      exists(
        dbx
          .select({ one: sql`1` })
          .from(T)
          .where(
            and(
              eq(T.organizationId, ctx.organizationId),
              eq(T.establishmentId, input.establishmentId),
              eq(T.employeeId, input.employeeId!),
            ),
          ),
      );
    const [e] = await dbx
      .select({ id: E.id })
      .from(E)
      .where(
        and(
          eq(E.id, input.employeeId),
          eq(E.organizationId, ctx.organizationId),
          or(eq(E.establishmentId, input.establishmentId), servedHere(S), servedHere(C)),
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
