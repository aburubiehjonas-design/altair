/**
 * Non-conformités des 7 derniers jours encore à traiter (appli HACCP, tour 169). Les alertes comptaient aussi celles dont
 * l'action corrective est close : une livraison réglée le lundi sonnait encore le dimanche. Une panne suivie par une sonde
 * compte pour un écart et non pour chacune de ses mesures (une toutes les cinq minutes).
 * Les registres, l'accueil et le suivi gardent leur total : ce qui a eu lieu a eu lieu.
 */
import { sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { serviceDayBetween } from "@/lib/db/service-day";
import { nonConformFrom, type NonConformCounts } from "@/lib/haccp/non-conform";
import { serviceDay } from "@/lib/haccp/service-time";
import { requireEstablishment } from "@/lib/services/core/scope";

export async function nonConformesATraiter(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<Required<NonConformCounts>> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  // Les 7 journées de la page ouverte par l'alerte et de l'accueil (C01-426), jamais 7 fois 24 heures.
  const today = serviceDay(now);
  const recent = (le: SQL) => serviceDayBetween(le, nonConformFrom(today), today);
  const R = schema.temperatureReadings,
    L = schema.receptionControls,
    C = schema.checklistRuns,
    H = schema.oilChecks,
    P = schema.productTemperatures,
    CA = schema.haccpCorrectiveActions;
  /** Enregistrements non conformes, non annulés, dont aucune action corrective n'est close. */
  const reste = (t: typeof R | typeof L | typeof C | typeof H | typeof P, le: SQL, ecart: SQL) =>
    sql`(SELECT count(*)::int FROM ${t} WHERE ${t.organizationId} = ${ctx.organizationId} AND ${t.establishmentId} = ${establishmentId} AND ${t.cancelledAt} IS NULL AND ${recent(le)} AND ${ecart} AND NOT EXISTS (SELECT 1 FROM ${CA} WHERE ${CA.organizationId} = ${ctx.organizationId} AND ${CA.sourceId} = ${t.id} AND ${CA.closedAt} IS NOT NULL))`;
  const produit = (froid: boolean) =>
    reste(P, sql`${P.startAt}`, sql`${P.conform} = false AND (${P.kind} = 'refroidissement') = ${froid}`);
  const r = await dbx.execute(sql`SELECT
    ${reste(R, sql`${R.readAt}`, sql`NOT ${R.conform} AND ${R.sensorId} IS NULL`)}
      + (SELECT count(*)::int FROM ${CA} WHERE ${CA.organizationId} = ${ctx.organizationId} AND ${CA.establishmentId} = ${establishmentId} AND ${CA.source} = 'sonde_hors_plage' AND ${CA.closedAt} IS NULL AND ${recent(sql`${CA.detectedAt}`)}) AS temperatures,
    ${reste(L, sql`${L.receivedAt}`, sql`NOT ${L.conform}`)} AS receptions,
    ${reste(C, sql`${C.doneAt}`, sql`${C.noCount} > 0`)} AS checklists,
    ${reste(H, sql`${H.checkedAt}`, sql`NOT ${H.conform}`)} AS huiles,
    ${produit(true)} AS refroidissement,
    ${produit(false)} AS produit`);
  const n = r.rows[0] as Record<keyof NonConformCounts, number>;
  return {
    temperatures: Number(n.temperatures),
    receptions: Number(n.receptions),
    checklists: Number(n.checklists),
    huiles: Number(n.huiles),
    refroidissement: Number(n.refroidissement),
    produit: Number(n.produit),
  };
}
