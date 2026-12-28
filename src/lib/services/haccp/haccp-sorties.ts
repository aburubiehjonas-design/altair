/**
 * « Fini » ou « Jeté » (appli HACCP, tour 167) : un produit entamé, décongelé ou préparé quitte la liste à vérifier d'un geste.
 * Avant, seule l'annulation de son étiquette le retirait, avec un motif et les droits d'un responsable, et le registre perdait
 * une étiquette pourtant juste. Ici l'étiquette reste intacte ; une erreur se retire sans rien effacer.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { serviceDayBetween } from "@/lib/db/service-day";
import { fmtLabelTime } from "@/lib/format/date-heure";
import { HaccpError } from "@/lib/haccp/errors";
import type { Sortie } from "@/lib/haccp/etat-etiquette";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Étiquettes soldées d'un geste : une ligne de l'accueil réunit toutes celles d'un produit à la même date. */
const MAX_ETIQUETTES = 500;
const O = schema.traceLabelOutcomes;
const T = schema.traceLabels;

/**
 * Note la sortie de ces étiquettes. `faites` : celles notées maintenant ; 0 si un collègue l'avait déjà fait. Une étiquette
 * annulée ou complétée entre-temps est laissée de côté.
 */
export async function noterSortie(
  ctx: AccessContext,
  traceIds: readonly string[],
  kind: string,
  dbx: DB = defaultDb,
): Promise<{ nom: string; faites: number }> {
  assertPermission(ctx, "haccp.record");
  if (kind !== "fini" && kind !== "jete") throw new HaccpError("Dites si le produit est fini ou jeté.");
  const ids = [...new Set(traceIds)];
  if (!ids.length || ids.length > MAX_ETIQUETTES || !ids.every(isUuid))
    throw new HaccpError("Produit introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    // Sous verrou, toujours dans le même ordre : un collègue peut annuler l'étiquette ou solder le même produit.
    const rows = await tx
      .select({
        id: T.id,
        establishmentId: T.establishmentId,
        nom: T.productLabel,
        production: T.productionName,
        usage: T.usage,
        cancelledAt: T.cancelledAt,
      })
      .from(T)
      .where(and(eq(T.organizationId, ctx.organizationId), inArray(T.id, ids)))
      .orderBy(T.id)
      .for("update");
    if (rows.length !== ids.length) throw new HaccpError("Produit introuvable.", { code: "introuvable" });
    for (const est of new Set(rows.map((r) => r.establishmentId))) await requireEstablishment(ctx, est, tx);
    if (rows.some((r) => r.usage === "reception"))
      throw new HaccpError("Une étiquette de réception ne se note ni finie ni jetée.");
    const vivantes = rows.filter((r) => !r.cancelledAt);
    if (!vivantes.length) throw new HaccpError("Cette étiquette est annulée.");
    const faites = await tx
      .insert(O)
      .values(
        vivantes.map((r) => ({
          organizationId: ctx.organizationId,
          establishmentId: r.establishmentId,
          traceLabelId: r.id,
          kind,
          recordedBy: ctx.userId,
        })),
      )
      .onConflictDoNothing()
      .returning({ traceLabelId: O.traceLabelId });
    if (faites.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "trace.outcome",
        entityType: "trace_label",
        entityId: faites[0]!.traceLabelId,
        after: { kind, etiquettes: faites.map((x) => x.traceLabelId) },
      });
    return { nom: rows[0]!.production ?? rows[0]!.nom, faites: faites.length };
  });
}

/** « Remettre » : noté fini ou jeté par erreur. Le produit revient dans la liste, la première note reste en base. */
export async function retirerSortie(ctx: AccessContext, traceId: string, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(traceId)) throw new HaccpError("Produit introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select({ establishmentId: T.establishmentId, nom: T.productLabel, production: T.productionName })
    .from(T)
    .where(and(eq(T.id, traceId), eq(T.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Produit introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [r] = await tx
      .update(O)
      .set({ removedAt: new Date(), removedBy: ctx.userId })
      .where(and(eq(O.organizationId, ctx.organizationId), eq(O.traceLabelId, traceId), isNull(O.removedAt)))
      .returning({ kind: O.kind });
    if (!r) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "trace.outcome_remove",
      entityType: "trace_label",
      entityId: traceId,
      before: { kind: r.kind },
    });
  });
  return t.production ?? t.nom;
}

export type SortieNotee = { kind: Sortie; at: Date; by: string };

/** Sorties notées de ces étiquettes, par identifiant d'étiquette. */
export async function sortiesNotees(
  ctx: AccessContext,
  traceIds: readonly (string | null)[],
  dbx: DB = defaultDb,
): Promise<Map<string, SortieNotee>> {
  assertPermission(ctx, "haccp.view");
  const ids = [...new Set(traceIds.filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const rows = await dbx
    .select({ id: O.traceLabelId, kind: O.kind, at: O.createdAt, by: schema.users.displayName })
    .from(O)
    .innerJoin(schema.users, eq(schema.users.id, O.recordedBy))
    .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.traceLabelId, ids), isNull(O.removedAt)));
  return new Map(rows.map((r) => [r.id, { kind: r.kind as Sortie, at: r.at, by: r.by }]));
}

/** Produits notés « Fini » ou « Jeté » sur ces journées HACCP, du plus récent au plus ancien (C01-456). */
export async function listSorties(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  period: { from: string; to: string },
  kind: Sortie,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  return dbx
    .select({
      id: O.id,
      establishmentId: O.establishmentId,
      nom: sql<string>`coalesce(${T.productionName}, ${T.productLabel})`,
      dlc: T.dlc,
      lot: T.lotNumber,
      at: O.createdAt,
    })
    .from(O)
    .innerJoin(T, eq(T.id, O.traceLabelId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, [...establishmentIds]),
        eq(O.kind, kind),
        isNull(O.removedAt),
        serviceDayBetween(O.createdAt, period.from, period.to),
      ),
    )
    .orderBy(desc(O.createdAt), desc(O.id));
}

/** « jeté le 28/12/2026 09:12, Paul » : la même phrase au registre, au dossier remis au contrôleur et dans la recherche d'un lot. */
export const texteSortie = (s: SortieNotee | null | undefined) =>
  s ? `${s.kind === "jete" ? "jeté" : "fini"} le ${fmtLabelTime(s.at)}, ${s.by}` : null;
