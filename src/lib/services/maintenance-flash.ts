/**
 * Signalement de maintenance venu du Flash (v0.188, cahier V2 §11) : contrat convenu avec le module Flash.
 * - Le Flash appelle `reportMaintenanceFromFlash` à sa validation, pour chaque point maintenance « À signaler ».
 * - S'il existe déjà une panne non résolue sur le même équipement, le signalement s'y ajoute (aucune panne en double) ;
 *   sinon une panne est créée (mêmes règles et notifications qu'une panne signalée à la main).
 * - Sans équipement précis, le signalement va sur l'équipement « Bâtiment et divers » de l'établissement, créé au besoin.
 * - Idempotent par `flashRef` : valider deux fois le même Flash ne crée rien de plus.
 */
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { ISSUE_SEVERITIES, type IssueSeverity } from "@/lib/ops/rules";
import { MaintenanceError, reportIssue } from "./maintenance";
import { sniffMime } from "./employee-space";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export const GENERAL_EQUIPMENT_NAME = "Bâtiment et divers";
const S = schema.maintenanceIssueSignals, P = schema.maintenanceIssues, E = schema.equipment;
const MAX_PHOTO = 5 * 1024 * 1024;

/** Équipements proposés dans la carte « À signaler » du Flash (menu facultatif). */
export async function flashMaintenanceEquipment(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.report");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.select({ id: E.id, name: E.name }).from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt)))
    .orderBy(asc(E.position), asc(E.name));
}

export const flashSignalSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  equipmentId: z.string().uuid().optional().nullable().transform((v) => v || null),
  text: z.string().trim().min(3, "Décrivez le problème en quelques mots").max(2000),
  severity: z.enum(ISSUE_SEVERITIES.map((x) => x.code) as [IssueSeverity, ...IssueSeverity[]]).optional().nullable().transform((v) => v ?? "genant"),
  photoMime: z.string().optional().nullable(),
  flashRef: z.string().trim().min(1).max(200),
});

async function generalEquipment(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<string> {
  const [found] = await dbx.select({ id: E.id }).from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId), eq(E.kind, "autre"), eq(E.name, GENERAL_EQUIPMENT_NAME), isNull(E.archivedAt))).limit(1);
  if (found) return found.id;
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(E).values({ organizationId: ctx.organizationId, establishmentId, name: GENERAL_EQUIPMENT_NAME, kind: "autre", tempTracked: false, createdBy: ctx.userId, position: 9999 })
      .returning({ id: E.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "equipment.create_general", entityType: "equipment", entityId: row!.id, after: { name: GENERAL_EQUIPMENT_NAME } });
    return row!.id;
  });
}

export async function reportMaintenanceFromFlash(
  ctx: AccessContext,
  input: { establishmentId: string; equipmentId?: string | null; text: string; severity?: IssueSeverity | null; photo?: Uint8Array | null; photoMime?: string | null; flashRef: string },
  dbx: DB = defaultDb,
): Promise<{ issueId: string; created: boolean }> {
  assertPermission(ctx, "maintenance.report");
  const d = flashSignalSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const [already] = await dbx.select({ issueId: S.issueId }).from(S).where(and(eq(S.organizationId, ctx.organizationId), eq(S.source, "flash"), eq(S.sourceRef, d.flashRef)));
  if (already) return { issueId: already.issueId, created: false };

  let equipmentId = d.equipmentId;
  if (equipmentId) {
    const [e] = await dbx.select({ est: E.establishmentId, archivedAt: E.archivedAt }).from(E).where(and(eq(E.id, equipmentId), eq(E.organizationId, ctx.organizationId)));
    if (!e || e.est !== d.establishmentId) throw new MaintenanceError("Équipement introuvable dans cet établissement.");
    if (e.archivedAt) throw new MaintenanceError("Cet équipement est archivé.");
  } else equipmentId = await generalEquipment(ctx, d.establishmentId, dbx);

  const photo = input.photo && input.photo.length ? input.photo : null;
  let mime: string | null = null;
  if (photo) {
    if (photo.length > MAX_PHOTO) throw new MaintenanceError("Photo trop lourde : 5 Mo au maximum.");
    mime = sniffMime(photo);
    if (!mime || !mime.startsWith("image/")) throw new MaintenanceError("La photo doit être une image JPEG, PNG ou WebP.");
  }

  // Une panne déjà ouverte sur le même équipement : le signalement la rejoint.
  const [open] = await dbx.select({ id: P.id }).from(P).where(and(eq(P.organizationId, ctx.organizationId), eq(P.equipmentId, equipmentId), ne(P.status, "resolu")))
    .orderBy(sql`${P.reportedAt} DESC`).limit(1);
  let issueId: string, created: boolean;
  if (open) { issueId = open.id; created = false; }
  else {
    const title = d.text.split(/\r?\n/)[0]!.slice(0, 160);
    const r = await reportIssue(ctx, { equipmentId, title: title.length >= 3 ? title : d.text.slice(0, 160), description: `Signalé dans le Flash. ${d.text}`.slice(0, 2000), severity: d.severity }, photo, dbx);
    issueId = r.id; created = true;
  }
  await dbx.transaction(async (tx) => {
    const [row] = await tx.insert(S).values({ organizationId: ctx.organizationId, establishmentId: d.establishmentId, issueId, source: "flash", sourceRef: d.flashRef, text: d.text,
      severity: d.severity, photo: mime ? Buffer.from(photo!) : null, photoMime: mime, createdIssue: created, reportedBy: ctx.userId }).onConflictDoNothing().returning({ id: S.id });
    if (row) await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "maintenance_issue.flash_signal", entityType: "maintenance_issue", entityId: issueId,
      after: { flashRef: d.flashRef, created, text: d.text } });
  });
  return { issueId, created };
}

/** Signalements Flash d'une panne (fiche de la panne). */
export async function issueSignals(ctx: AccessContext, issueId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  const rows = await dbx.select({ id: S.id, establishmentId: S.establishmentId, text: S.text, reportedAt: S.reportedAt, createdIssue: S.createdIssue, by: schema.users.displayName, hasPhoto: sql<boolean>`${S.photo} IS NOT NULL` })
    .from(S).innerJoin(schema.users, eq(schema.users.id, S.reportedBy))
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.issueId, issueId))).orderBy(asc(S.reportedAt));
  for (const est of new Set(rows.map((r) => r.establishmentId))) await requireEstablishment(ctx, est, dbx);
  return rows;
}
