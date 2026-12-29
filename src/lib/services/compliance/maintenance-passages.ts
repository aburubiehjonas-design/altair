/**
 * Audit 360°, chantier 06, tours 76 et 77 : le passage prévu d'un dépanneur, pour une panne (C06-211) ou pour l'entretien d'un
 * équipement (C06-212). La date d'une panne est écrite avec sa nouvelle ; celle d'un entretien l'est ici. Les deux se lisent
 * dans le journal : le dernier rendez-vous écrit remplace l'autre. Une intervention faite depuis le termine, comme une panne
 * marquée réparée ; une vieille visite recopiée après coup ne l'efface pas (C06-241).
 */
import { and, desc, eq, inArray, isNull, max, ne, sql } from "drizzle-orm";
import { allFor } from "@/lib/db/concurrency";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { isCalendarDay } from "@/lib/format/date-heure";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";
import { MaintenanceError } from "./maintenance";

const G = schema.auditLog,
  E = schema.equipment,
  I = schema.maintenanceInterventions,
  P = schema.maintenanceIssues;
const EQUIPMENT_ACTION = "equipment.visit";

/** Jour d'un passage à venir. Un jour déjà passé ne s'annonce pas : l'intervention se note. */
export function visitDay(value: string, today: string = todayParis()): string {
  const on = value.trim();
  if (!isCalendarDay(on))
    throw new MaintenanceError("Date du passage incomplète : choisissez le jour, le mois et l'année.");
  if (on < today) throw new MaintenanceError("Ce jour est déjà passé : notez plutôt l'intervention.");
  const far = yearTooFar(today, on, 1);
  if (far) throw new MaintenanceError(far);
  return on;
}

/** Passages encore attendus, par panne ou par équipement. L'appelant a vérifié les droits. */
export async function plannedVisits(
  organizationId: string,
  of: "maintenance_issue" | "equipment",
  ids: readonly string[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const target = of === "equipment" ? I.equipmentId : I.issueId;
  const [rows, done, repaired, retired] = await allFor(dbx, [
    () =>
      dbx
        .selectDistinctOn([G.entityId], {
          id: G.entityId,
          on: sql<string | null>`${G.after}->>'visitOn'`,
          at: G.createdAt,
        })
        .from(G)
        .where(
          and(
            eq(G.organizationId, organizationId),
            eq(G.entityType, of),
            inArray(G.entityId, [...ids]),
            eq(G.action, of === "equipment" ? EQUIPMENT_ACTION : "maintenance_issue.note"),
            // Une nouvelle sans date ne touche pas au rendez-vous.
            sql`${G.after} ? 'visitOn'`,
          ),
        )
        .orderBy(G.entityId, desc(G.createdAt), desc(G.id)),
    () =>
      dbx
        .select({ id: target, on: I.performedOn, at: I.createdAt })
        .from(I)
        .where(
          and(
            eq(I.organizationId, organizationId),
            inArray(target, [...ids]),
            isNull(I.cancelledAt),
            // Réparer une panne n'est pas l'entretien prévu.
            of === "equipment" ? ne(I.kind, "curative") : undefined,
          ),
        ),
    // Réparée sans intervention notée, puis rouverte : l'ancien rendez-vous ne revient pas (C06-242). Un équipement retiré puis
    // remis en service non plus : il revenait en « rien de noté depuis », pour un passage qui n'avait plus lieu (C06-395).
    () =>
      dbx
        .select({ id: G.entityId, at: max(G.createdAt) })
        .from(G)
        .where(
          and(
            eq(G.organizationId, organizationId),
            eq(G.entityType, of),
            inArray(G.entityId, [...ids]),
            of === "equipment"
              ? eq(G.action, "equipment.archive")
              : and(eq(G.action, "maintenance_issue.status"), sql`${G.after}->>'status' = 'resolu'`),
          ),
        )
        .groupBy(G.entityId),
    // Même règle pour la panne d'un équipement retiré puis remis en service : son rendez-vous d'avant ne revient pas (C06-436).
    () =>
      of === "equipment"
        ? []
        : dbx
            .select({ id: P.id, at: max(G.createdAt) })
            .from(G)
            .innerJoin(P, sql`${P.equipmentId}::text = ${G.entityId}`)
            .where(
              and(
                eq(G.organizationId, organizationId),
                eq(G.entityType, "equipment"),
                eq(G.action, "equipment.archive"),
                inArray(P.id, [...ids]),
              ),
            )
            .groupBy(P.id),
  ]);
  const closed = new Map(repaired.map((r) => [r.id, r.at]));
  for (const r of retired) {
    const known = closed.get(r.id);
    if (r.at && (!known || known < r.at)) closed.set(r.id, r.at);
  }
  for (const r of rows) {
    if (!r.on) continue;
    const planned = todayParis(r.at);
    // Notée après le rendez-vous et faite depuis. Le jour même, pour un passage prévu plus tard, c'est la visite d'avant.
    const visited = done.some((d) => d.id === r.id && d.at > r.at && (d.on > planned || d.on >= r.on!));
    const end = closed.get(r.id!);
    if (!visited && !(end && end > r.at)) out.set(r.id!, r.on);
  }
  return out;
}

/** Rendez-vous d'entretien pris, déplacé (`day`) ou annulé (`null`). */
export async function planEquipmentVisit(ctx: AccessContext, id: string, day: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  const on = day === null ? null : visitDay(day);
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `equipement-passage:${id}`);
    const t = tx as unknown as DB;
    const [e] = await t
      .select({ establishmentId: E.establishmentId, name: E.name })
      .from(E)
      .where(and(sql`${E.id}::text = ${id}`, eq(E.organizationId, ctx.organizationId), isNull(E.archivedAt)));
    if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, e.establishmentId, t);
    const before = (await plannedVisits(ctx.organizationId, "equipment", [id], t)).get(id) ?? null;
    if (before === on) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: EQUIPMENT_ACTION,
      entityType: "equipment",
      entityId: id,
      before: { visitOn: before },
      after: { name: e.name, visitOn: on },
    });
  });
}
