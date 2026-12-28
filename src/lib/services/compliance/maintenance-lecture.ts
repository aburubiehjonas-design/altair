/** Lecture des pannes, de leurs photos et des interventions. */
import { sql, eq, and, isNull, or, ne, gte, desc, inArray } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isUuid } from "@/lib/services/compliance/maintenance-commun";

const issueCols = {
  id: schema.maintenanceIssues.id,
  establishmentId: schema.maintenanceIssues.establishmentId,
  equipmentId: schema.maintenanceIssues.equipmentId,
  title: schema.maintenanceIssues.title,
  description: schema.maintenanceIssues.description,
  severity: schema.maintenanceIssues.severity,
  status: schema.maintenanceIssues.status,
  reportedAt: schema.maintenanceIssues.reportedAt,
  resolvedAt: schema.maintenanceIssues.resolvedAt,
  resolution: schema.maintenanceIssues.resolution,
  hasPhoto: sql<boolean>`${schema.maintenanceIssues.photo} IS NOT NULL`,
  /** Équipement retiré : sa panne n'est plus à suivre, elle reste dans l'historique. */
  retired: sql<boolean>`${schema.equipment.archivedAt} IS NOT NULL`,
};

export async function listIssues(
  ctx: AccessContext,
  establishmentId: string,
  /** `repairedSince` : avec `openOnly`, garde aussi les pannes réparées depuis ce jour. */
  opts: { openOnly?: boolean; repairedSince?: Date; equipmentId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const p = schema.maintenanceIssues;
  return dbx
    .select({ ...issueCols, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(p)
    .innerJoin(schema.equipment, eq(schema.equipment.id, p.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.reportedBy))
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        eq(p.establishmentId, establishmentId),
        opts.openOnly
          ? and(
              isNull(schema.equipment.archivedAt),
              opts.repairedSince
                ? or(ne(p.status, "resolu"), gte(p.resolvedAt, opts.repairedSince))
                : ne(p.status, "resolu"),
            )
          : undefined,
        opts.equipmentId && isUuid(opts.equipmentId) ? eq(p.equipmentId, opts.equipmentId) : undefined,
      ),
    )
    .orderBy(
      sql`case ${p.status} when 'resolu' then 1 else 0 end`,
      // La gravité classe ce qui reste à faire. L'historique, lui, va du plus récent au plus ancien (C06-229).
      sql`case when ${p.status} = 'resolu' then 3 when ${p.severity} = 'bloquant' then 0 when ${p.severity} = 'genant' then 1 else 2 end`,
      desc(p.reportedAt),
    )
    .limit(500);
}

export async function getIssue(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new MaintenanceError("Panne introuvable.", { code: "introuvable" });
  const p = schema.maintenanceIssues;
  const [r] = await dbx
    .select({
      ...issueCols,
      reportedBy: p.reportedBy,
      warrantyUntil: schema.equipment.warrantyUntil,
      servicePartner: schema.equipment.servicePartner,
      servicePhone: schema.equipment.servicePhone,
      equipmentName: schema.equipment.name,
      equipmentKind: schema.equipment.kind,
      // Ce que le dépanneur demande au téléphone (C06-200).
      brand: schema.equipment.brand,
      model: schema.equipment.model,
      serialNumber: schema.equipment.serialNumber,
      establishmentName: schema.establishments.name,
      address: sql<
        string | null
      >`nullif(concat_ws(', ', nullif(btrim(${schema.establishments.addressLine}), ''), nullif(concat_ws(' ', nullif(btrim(${schema.establishments.postalCode}), ''), nullif(btrim(${schema.establishments.city}), '')), '')), '')`,
      by: schema.users.displayName,
    })
    .from(p)
    .innerJoin(schema.equipment, eq(schema.equipment.id, p.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, p.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.reportedBy))
    .where(and(eq(p.id, id), eq(p.organizationId, ctx.organizationId)));
  if (!r) throw new MaintenanceError("Panne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

/**
 * Qui s'occupe de chaque panne prise en charge, et depuis quand : lu dans le journal, où la prise en charge est déjà écrite.
 * La fiche disait seulement « Prise en charge », deux responsables pouvaient appeler le même dépanneur (C06-182).
 */
export async function issuesTakenBy(
  ctx: AccessContext,
  issues: readonly { id: string; status: string }[],
  dbx: DB = defaultDb,
): Promise<Map<string, { by: string; at: Date; gone: boolean }>> {
  assertPermission(ctx, "maintenance.view");
  const ids = issues.filter((i) => i.status === "en_cours").map((i) => i.id);
  if (!ids.length) return new Map();
  const G = schema.auditLog,
    M = schema.memberships;
  const rows = await dbx
    .selectDistinctOn([G.entityId], {
      id: G.entityId,
      by: schema.users.displayName,
      at: G.createdAt,
      // Accès retiré depuis : personne ne suit plus cette panne, il faut le dire (C06-382).
      gone: sql<boolean>`not exists (select 1 from ${M} where ${and(eq(M.userId, G.userId), eq(M.organizationId, G.organizationId))})`,
    })
    .from(G)
    .innerJoin(schema.users, eq(schema.users.id, G.userId))
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(G.entityType, "maintenance_issue"),
        inArray(G.entityId, ids),
        sql`${G.after}->>'status' = 'en_cours'`,
      ),
    )
    .orderBy(G.entityId, desc(G.createdAt), desc(G.id));
  return new Map(rows.map((r) => [r.id!, { by: r.by, at: r.at, gone: r.gone }]));
}

export async function readIssuePhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new MaintenanceError("Photo introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({
      establishmentId: schema.maintenanceIssues.establishmentId,
      photo: schema.maintenanceIssues.photo,
      mime: schema.maintenanceIssues.photoMime,
    })
    .from(schema.maintenanceIssues)
    .where(and(eq(schema.maintenanceIssues.id, id), eq(schema.maintenanceIssues.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new MaintenanceError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}

export async function listInterventions(
  ctx: AccessContext,
  establishmentId: string,
  opts: { equipmentId?: string; issueId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const i = schema.maintenanceInterventions;
  return dbx
    .select({ i, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(i)
    .innerJoin(schema.equipment, eq(schema.equipment.id, i.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, i.recordedBy))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(i.establishmentId, establishmentId),
        opts.equipmentId && isUuid(opts.equipmentId) ? eq(i.equipmentId, opts.equipmentId) : undefined,
        opts.issueId && isUuid(opts.issueId) ? eq(i.issueId, opts.issueId) : undefined,
      ),
    )
    .orderBy(desc(i.performedOn), desc(i.createdAt))
    .limit(1000);
}
