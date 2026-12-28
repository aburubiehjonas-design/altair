/**
 * Réglages d'un équipement ou d'un poste tels qu'ils étaient un jour donné (audit 360° HACCP, C01-201).
 *
 * Le dossier et le suivi jugeaient les jours passés avec le réglage d'aujourd'hui : passer un frigo de 1 à 2 relevés par jour
 * rendait « incomplets » des mois entiers, réactiver un équipement rendait manquants les jours où il était à l'arrêt, et
 * ne plus suivre un frigo effaçait ses oublis. Lu dans le journal d'audit, qui garde la fiche avant et après chaque
 * changement : ni colonne ni migration.
 */
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { serviceDayStart } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";

export type Reglage = {
  archivedAt: Date | null;
  /** Équipements. */
  readingsPerDay?: number;
  tempTracked?: boolean;
  /** Postes de nettoyage. */
  frequency?: string;
};
type Fiche = "equipment" | "cleaning_task" | "cleaning_zone" | "checklist_template";
type Lu = {
  archivedAt: string | null;
  readingsPerDay: string | null;
  tempTracked: string | null;
  frequency: string | null;
};

/** En service ce jour-là : le jour du retrait n'est pas exigé. */
export const enService = (r: Reglage, day: string) => !r.archivedAt || serviceDay(r.archivedAt) > day;

/**
 * Rend, pour une fiche et un jour, les réglages en vigueur ce jour-là : un seul d'habitude, plusieurs le jour d'un
 * changement (l'appelant retient alors le moins exigeant).
 */
export async function reglagesPasses(dbx: DB, organizationIds: string[], type: Fiche, ids: string[], from: string) {
  const A = schema.auditLog;
  const lu = (col: "before" | "after") => sql<Lu | null>`CASE WHEN ${A[col]} IS NULL THEN NULL ELSE jsonb_build_object(
    'archivedAt', ${A[col]}->>'archivedAt', 'readingsPerDay', ${A[col]}->>'readingsPerDay',
    'tempTracked', ${A[col]}->>'tempTracked', 'frequency', ${A[col]}->>'frequency') END`;
  const rows = ids.length
    ? await dbx
        .select({ id: A.entityId, action: A.action, at: A.createdAt, before: lu("before"), after: lu("after") })
        .from(A)
        .where(
          and(
            inArray(A.organizationId, organizationIds),
            eq(A.entityType, type),
            inArray(A.action, [`${type}.update`, `${type}.archive`, `${type}.restore`]),
            inArray(A.entityId, ids),
            gte(A.createdAt, serviceDayStart(from)),
          ),
        )
        .orderBy(asc(A.createdAt))
    : [];
  const byId = new Map<string, { day: string; before: Lu | null; after: Lu | null }[]>();
  for (const r of rows) {
    // C01-401 : « Supprimer » un poste n'écrivait que sa fiche d'avant. Il restait exigé, et manquant, le jour de son retrait.
    const after =
      r.after ??
      (r.before && r.action.endsWith(".archive")
        ? { ...r.before, archivedAt: r.before.archivedAt ?? r.at.toISOString() }
        : null);
    byId.set(r.id!, [...(byId.get(r.id!) ?? []), { day: serviceDay(r.at), before: r.before, after }]);
  }

  return (id: string, day: string, actuel: Reglage): Reglage[] => {
    const events = byId.get(id) ?? [];
    const i = events.findIndex((e) => e.day >= day);
    if (i < 0) return [actuel];
    const read = (l: Lu): Reglage => ({
      archivedAt: l.archivedAt ? new Date(l.archivedAt) : null,
      readingsPerDay: l.readingsPerDay ? Number(l.readingsPerDay) : actuel.readingsPerDay,
      tempTracked: l.tempTracked ? l.tempTracked === "true" : actuel.tempTracked,
      frequency: l.frequency ?? actuel.frequency,
    });
    const states = [events[i]!.before, ...events.filter((e) => e.day === day).map((e) => e.after)].filter((x) => !!x);
    return states.length ? states.map(read) : [actuel];
  };
}

/** Relevés attendus ce jour-là : le moins exigeant des réglages du jour, zéro si l'équipement n'était pas suivi. */
export const relevesAttendus = (states: Reglage[], day: string): number =>
  Math.min(...states.map((r) => (r.tempTracked && enService(r, day) ? (r.readingsPerDay ?? 0) : 0)));

/** Rythme du poste ce jour-là : « service », « jour », ou rien de quotidien. */
export function rythmeQuotidien(task: Reglage[], zone: Reglage[], day: string): "jour" | "service" | null {
  if (![...task, ...zone].every((r) => enService(r, day))) return null;
  if (task.every((r) => r.frequency === "service")) return "service";
  return task.every((r) => r.frequency === "service" || r.frequency === "jour") ? "jour" : null;
}

/**
 * Jours de fermeture habituels en vigueur un jour passé (C01-202) : passer de « fermé le lundi » à « fermé le mardi » rendait
 * manquants tous les lundis d'avant et effaçait les oublis des mardis. Le premier réglage, lui, décrit aussi le passé : avant
 * lui, rien n'était dit. Rend `actuel` quand rien n'a changé depuis.
 */
export async function fermeturesPassees(dbx: DB, organizationIds: string[], establishmentIds: string[], from: string) {
  const A = schema.auditLog;
  const rows =
    establishmentIds.length && from < serviceDay(new Date())
      ? await dbx
          .select({ id: A.entityId, at: A.createdAt, closed: sql<number[] | null>`${A.before}->'closedWeekdays'` })
          .from(A)
          .where(
            and(
              inArray(A.organizationId, organizationIds),
              eq(A.entityType, "haccp_day_settings"),
              eq(A.action, "haccp_day_settings.closed_days"),
              inArray(A.entityId, establishmentIds),
              gte(A.createdAt, serviceDayStart(from)),
            ),
          )
          .orderBy(asc(A.createdAt))
      : [];
  // Un seul état par jour de changement, celui du matin : un essai annulé dans la journée ne compte pas.
  const byId = new Map<string, { day: string; closed: number[] | null }[]>();
  for (const r of rows) {
    const list = byId.get(r.id!) ?? [];
    const day = serviceDay(r.at);
    if (list.at(-1)?.day !== day) list.push({ day, closed: Array.isArray(r.closed) ? r.closed : null });
    byId.set(r.id!, list);
  }
  return (id: string, day: string, actuel: number[] | null) =>
    (byId.get(id) ?? []).find((e) => e.closed && e.day > day)?.closed ?? actuel;
}
