/**
 * Audit 360°, chantier 06, tour 68 : suivi d'une panne entre le signalement et la réparation.
 * - Nouvelles (« Réparateur attendu jeudi à 14 h ») : rien ne permettait de les écrire, l'équipe redemandait (C06-198). Elles
 *   se lisent dans le journal, comme la prise en charge : une nouvelle ne se modifie pas, la suivante la complète.
 * - Pannes déjà réparées sur le même équipement, avec ce qui avait été fait (C06-197).
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { MaintenanceError, getIssue } from "./maintenance";
import { plannedVisits, visitDay } from "./maintenance-passages";

const G = schema.auditLog,
  P = schema.maintenanceIssues;
const ACTION = "maintenance_issue.note";
const noteSchema = z.string().trim().max(300, "Nouvelle : 300 caractères au plus");

/** `visitOn` : passage annoncé (une date) ou annulé (`null`) par cette nouvelle ; absent, elle n'en parle pas (C06-211). */
export type IssueNote = { id: string; text: string; visitOn?: string | null; by: string; at: Date };

/** Nouvelles de chaque panne, la plus récente d'abord. L'appelant a déjà lu ces pannes avec ses droits. */
export async function issueNotes(
  ctx: AccessContext,
  issueIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, IssueNote[]>> {
  assertPermission(ctx, "maintenance.view");
  const out = new Map<string, IssueNote[]>();
  if (!issueIds.length) return out;
  const rows = await dbx
    .select({ id: G.id, issueId: G.entityId, after: G.after, by: schema.users.displayName, at: G.createdAt })
    .from(G)
    .innerJoin(schema.users, eq(schema.users.id, G.userId))
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(G.entityType, "maintenance_issue"),
        eq(G.action, ACTION),
        inArray(G.entityId, [...issueIds]),
      ),
    )
    .orderBy(desc(G.createdAt), desc(G.id));
  for (const r of rows) {
    const { note: text = "", visitOn } = (r.after ?? {}) as { note?: string; visitOn?: string | null };
    if (!text && visitOn === undefined) continue;
    const list = out.get(r.issueId!) ?? [];
    list.push({ id: String(r.id), text, ...(visitOn === undefined ? {} : { visitOn }), by: r.by, at: r.at });
    out.set(r.issueId!, list);
  }
  return out;
}

/** Une nouvelle, un passage prévu, ou les deux. `visit` : jour du passage, `null` pour l'annuler, vide pour ne pas en parler. */
export async function addIssueNote(
  ctx: AccessContext,
  id: string,
  text: string,
  dbx: DB = defaultDb,
  visit: string | null = "",
) {
  assertPermission(ctx, "maintenance.manage");
  const note = noteSchema.parse(text);
  const visitOn = visit === null ? null : visit.trim() ? visitDay(visit) : undefined;
  if (visitOn === undefined && note.length < 3) throw new MaintenanceError("Écrivez la nouvelle en quelques mots.");
  await getIssue(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `panne-nouvelle:${id}`);
    const issue = await getIssue(ctx, id, tx as unknown as DB);
    if (issue.status === "resolu") throw new MaintenanceError("Cette panne est réparée : il n'y a plus rien à suivre.");
    // Double appui : la même nouvelle n'est écrite qu'une fois.
    const [last] = (await issueNotes(ctx, [id], tx as unknown as DB)).get(id) ?? [];
    if (last?.text === note && last.visitOn === visitOn) return;
    if (
      visitOn === null &&
      !(await plannedVisits(ctx.organizationId, "maintenance_issue", [id], tx as unknown as DB)).size
    )
      throw new MaintenanceError("Aucun passage n'est prévu pour cette panne.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ACTION,
      entityType: "maintenance_issue",
      entityId: id,
      after: visitOn === undefined ? { note } : { note, visitOn },
    });
  });
}

/** Autres pannes déjà réparées sur le même équipement : la plus récente d'abord. */
export async function pastRepairs(
  ctx: AccessContext,
  issue: { id: string; equipmentId: string; establishmentId: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, issue.establishmentId, dbx);
  return dbx
    .select({ id: P.id, title: P.title, resolution: P.resolution, resolvedAt: P.resolvedAt })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, issue.establishmentId),
        eq(P.equipmentId, issue.equipmentId),
        eq(P.status, "resolu"),
        ne(P.id, issue.id),
      ),
    )
    .orderBy(desc(P.resolvedAt))
    .limit(20);
}
