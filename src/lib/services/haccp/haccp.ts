/**
 * HACCP (lot 5, étape 1) : équipements, relevés de température, contrôles à réception, tableau de bord.
 * Règles : un relevé n'est jamais inventé ni modifié (spec §20) ; l'heure est celle de l'enregistrement ;
 * une erreur s'annule avec un motif (trace conservée, garde en base) ; une non-conformité exige une action corrective.
 */
import { ordreNom } from "@/lib/db/contient";
import { ouvreUnEcart } from "@/lib/db/ecarts-temperature";
import { rangerParNom } from "@/lib/format/ordre";
import { sql, and, eq, inArray, isNull, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { serviceDayBetween, serviceDayStart } from "@/lib/db/service-day";
import { nonConformFrom } from "@/lib/haccp/non-conform";
import { serviceDay } from "@/lib/haccp/service-time";
import { type Freshness, freshness } from "@/lib/haccp/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayRound } from "@/lib/services/haccp/haccp-temperatures";

/* ──────────────── Tableau de bord ──────────────── */

export type ModuleStat = { last: Date | null; total: number; freshness: Freshness };
export type HaccpEstablishmentStatus = {
  establishmentId: string;
  name: string;
  temperatures: Omit<ModuleStat, "total">;
  receptions: ModuleStat;
  /** Tournée du jour : relevés attendus et faits (équipements suivis). */
  today: { equipment: number; expected: number; done: number; missing: string[] };
  nonConform7d: number;
  /** Même total, registre par registre. */
  nonConform: { temperatures: number; receptions: number };
};

/** Nombre de relevés de chaque établissement depuis le début : lu par le seul Suivi, qui l'affiche. */
export async function temperatureTotals(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return new Map<string, number>();
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  const rows = await dbx
    .select({ id: r.establishmentId, n: sql<number>`count(*)::int` })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        isNull(r.cancelledAt),
      ),
    )
    .groupBy(r.establishmentId);
  return new Map(rows.map((x) => [x.id, x.n]));
}

export async function haccpDashboard(
  ctx: AccessContext,
  establishmentIds: string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<HaccpEstablishmentStatus[]> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  const ests = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        inArray(schema.establishments.id, establishmentIds),
      ),
    )
    .orderBy(ordreNom(schema.establishments.name));
  const r = schema.temperatureReadings,
    c = schema.receptionControls;
  const today = serviceDay(now);
  const recent = (col: unknown) => serviceDayBetween(col, nonConformFrom(today), today);
  const out: HaccpEstablishmentStatus[] = [];
  for (const e of rangerParNom(ests, (x) => x.name)) {
    await requireEstablishment(ctx, e.id, dbx);
    const [t] = await dbx
      .select({ last: r.readAt })
      .from(r)
      .where(and(eq(r.organizationId, ctx.organizationId), eq(r.establishmentId, e.id), isNull(r.cancelledAt)))
      .orderBy(desc(r.readAt))
      .limit(1);
    const [rc] = await dbx
      .select({ last: sql<Date | null>`max(${c.receivedAt})`, total: sql<number>`count(*)::int` })
      .from(c)
      .where(and(eq(c.establishmentId, e.id), isNull(c.cancelledAt)));
    const [nc1] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(r)
      .where(
        and(
          eq(r.establishmentId, e.id),
          isNull(r.cancelledAt),
          ouvreUnEcart(serviceDayStart(nonConformFrom(today))),
          recent(r.readAt),
        ),
      );
    const [nc2] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(c)
      .where(and(eq(c.establishmentId, e.id), isNull(c.cancelledAt), eq(c.conform, false), recent(c.receivedAt)));
    const round = await todayRound(ctx, e.id, now, dbx);
    const toDate = (v: Date | string | null) => (v ? new Date(v) : null);
    const tl = toDate(t?.last ?? null),
      rl = toDate(rc!.last);
    out.push({
      establishmentId: e.id,
      name: e.name,
      temperatures: { last: tl, freshness: freshness(tl, now) },
      receptions: { last: rl, total: Number(rc!.total), freshness: freshness(rl, now) },
      today: {
        equipment: round.length,
        expected: round.reduce((s, x) => s + x.expected, 0),
        done: round.reduce((s, x) => s + Math.min(x.todayCount, x.expected), 0),
        missing: round.filter((x) => x.todayCount < x.expected).map((x) => x.equipment.name),
      },
      nonConform7d: Number(nc1!.n) + Number(nc2!.n),
      nonConform: { temperatures: Number(nc1!.n), receptions: Number(nc2!.n) },
    });
  }
  return out;
}
