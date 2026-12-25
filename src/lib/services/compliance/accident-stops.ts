/**
 * Arrêts pour accident lus là où le responsable les note : les jours posés au planning (audit 360°, chantier 06, tour 52).
 * Les demandes d'absence ne les contiennent jamais, le salarié ne peut pas y choisir un accident (C06-168).
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { accidentStopsOf, sameStop, type AccidentKind, type AccidentStop } from "@/lib/admin/accidents";
import { addDays } from "@/lib/team/planning";

/**
 * Arrêts d'un établissement ou de quelques salariés, du plus ancien au plus récent. Un arrêt qui touche le début de la
 * période lue (`since`) peut avoir commencé avant : l'appelant prend quelques jours de marge. L'appelant vérifie les droits.
 */
export async function accidentStops(
  organizationId: string,
  who: { establishmentId: string } | { employeeIds: string[] },
  since: string,
  kinds: readonly AccidentKind[],
  dbx: DB,
): Promise<AccidentStop[]> {
  const A = schema.planningAbsences,
    E = schema.employees,
    G = schema.auditLog;
  if ("employeeIds" in who && !who.employeeIds.length) return [];
  const days = await dbx
    .select({ employeeId: A.employeeId, kind: A.kind, date: A.date, notedAt: A.createdAt })
    .from(A)
    .innerJoin(E, eq(E.id, A.employeeId))
    .where(
      and(
        eq(A.organizationId, organizationId),
        "establishmentId" in who ? eq(E.establishmentId, who.establishmentId) : inArray(A.employeeId, who.employeeIds),
        inArray(A.kind, [...kinds]),
        gte(A.date, since),
      ),
    );
  const stops = accidentStopsOf(days as Parameters<typeof accidentStopsOf>[0]);
  if (!stops.length) return stops;
  // Reposer ou prolonger un arrêt réécrit ses jours : le journal garde le moment où il a été noté la première fois.
  const gestures = await dbx
    .select({
      employeeId: G.entityId,
      kind: sql<string>`${G.after}->>'kind'`,
      from: sql<string>`${G.after}->>'from'`,
      to: sql<string>`${G.after}->>'until'`,
      at: G.createdAt,
    })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        gte(G.createdAt, new Date(`${addDays(since, -1)}T00:00:00Z`)),
        eq(G.action, "absence.set"),
        eq(G.entityType, "employee"),
        inArray(G.entityId, [...new Set(stops.map((s) => s.employeeId))]),
        inArray(sql`${G.after}->>'kind'`, [...kinds]),
      ),
    );
  for (const s of stops)
    for (const g of gestures)
      if (g.employeeId === s.employeeId && g.kind === s.kind && g.at < s.notedAt && sameStop(s, g)) s.notedAt = g.at;
  return stops;
}
