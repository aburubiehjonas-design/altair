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
import { DOUBLE_GESTE_SECONDES, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { MaintenanceError } from "./maintenance";
import { getIssue } from "./maintenance-lecture";
import { reopenStillBroken } from "./maintenance-etat";
import { tellIssue } from "./maintenance-signalements";
import { plannedVisits, visitDay } from "./maintenance-passages";

const G = schema.auditLog,
  P = schema.maintenanceIssues;
const ACTION = "maintenance_issue.note";
/** Mot d'une personne de l'équipe : une action à part, il ne dit pas que quelqu'un s'occupe de la panne. */
const TEAM_ACTION = "maintenance_issue.precision";
const noteSchema = z.string().trim().max(300, "Nouvelle : 300 caractères au plus");

/** `visitOn` : passage annoncé (une date) ou annulé (`null`) par cette nouvelle ; absent, elle n'en parle pas (C06-211). */
export type IssueNote = { id: string; text: string; visitOn?: string | null; by: string; byId: string; at: Date };

/** Double appui : la même personne, à l'instant. Redit une semaine après ou par un collègue, le même mot est une nouvelle (C06-311). */
const doubleAppui = (last: IssueNote | undefined, userId: string, note: string) =>
  last?.text === note && last.byId === userId && Date.now() - last.at.getTime() < DOUBLE_GESTE_SECONDES * 1000;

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
    .select({
      id: G.id,
      issueId: G.entityId,
      after: G.after,
      by: schema.users.displayName,
      byId: schema.users.id,
      at: G.createdAt,
    })
    .from(G)
    .innerJoin(schema.users, eq(schema.users.id, G.userId))
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(G.entityType, "maintenance_issue"),
        inArray(G.action, [ACTION, TEAM_ACTION]),
        inArray(G.entityId, [...issueIds]),
      ),
    )
    .orderBy(desc(G.createdAt), desc(G.id));
  for (const r of rows) {
    const { note: text = "", visitOn } = (r.after ?? {}) as { note?: string; visitOn?: string | null };
    if (!text && visitOn === undefined) continue;
    const list = out.get(r.issueId!) ?? [];
    list.push({
      id: String(r.id),
      text,
      ...(visitOn === undefined ? {} : { visitOn }),
      by: r.by,
      byId: r.byId,
      at: r.at,
    });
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
    if (doubleAppui(last, ctx.userId, note) && last!.visitOn === visitOn) return;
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

/** Une panne revenue des semaines après est une autre panne : elle se signale à neuf. */
export const STILL_BROKEN_DAYS = 30;
/** L'équipe peut encore dire que cette réparation n'a pas tenu. */
export const canSayStillBroken = (
  issue: { status: string; resolvedAt: Date | null; retired: boolean },
  now: Date = new Date(),
) =>
  issue.status === "resolu" &&
  !issue.retired &&
  !!issue.resolvedAt &&
  now.getTime() - issue.resolvedAt.getTime() < STILL_BROKEN_DAYS * 86_400_000;

/**
 * Ce que voit une personne qui signale les pannes sans les gérer (C06-270). Panne en cours : une précision (« ne démarre plus du
 * tout »). Panne notée réparée : elle ne l'est pas, elle se rouvre. Les responsables reçoivent ce mot aussitôt.
 */
export async function addPrecision(
  ctx: AccessContext,
  id: string,
  text: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ reopened: boolean; told?: boolean }> {
  assertPermission(ctx, "maintenance.report");
  const note = noteSchema.parse(text);
  if (note.length < 3) throw new MaintenanceError("Écrivez en quelques mots ce que vous voyez.");
  await getIssue(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `panne-nouvelle:${id}`);
    const issue = await getIssue(ctx, id, tx as unknown as DB);
    if (issue.retired) throw new MaintenanceError("Cet équipement a été retiré : sa panne n'est plus suivie.");
    // Double appui : le même mot n'est écrit et envoyé qu'une fois.
    const [last] = (await issueNotes(ctx, [id], tx as unknown as DB)).get(id) ?? [];
    if (doubleAppui(last, ctx.userId, note) && issue.status !== "resolu") return { reopened: false };
    const repaired = issue.status === "resolu";
    if (repaired && !canSayStillBroken(issue, now))
      throw new MaintenanceError("Cette réparation est ancienne : signalez une nouvelle panne.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: TEAM_ACTION,
      entityType: "maintenance_issue",
      entityId: id,
      after: { note },
    });
    if (repaired) return { reopened: true, told: (await reopenStillBroken(tx, ctx, issue, note))?.told };
    const told = await tellIssue(
      tx,
      ctx,
      { id, title: `${issue.title} : ${note}`, severity: issue.severity as "mineur" },
      { name: issue.equipmentName, establishmentId: issue.establishmentId },
      "complétée",
    );
    return { reopened: false, told };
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
