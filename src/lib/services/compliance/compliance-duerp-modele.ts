import { and, eq, isNull, sql, inArray } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { DUERP_TEMPLATE } from "@/lib/compliance/duerp";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { audit, type Tx, U, R } from "@/lib/services/compliance/compliance-duerp-commun";
import { getDuerp } from "@/lib/services/compliance/compliance-duerp";

/**
 * Charge le modèle restaurant (unités et dangers proposés, sans cotation). Refusé si le DUERP contient déjà des unités.
 * `units` : celles que le restaurant a vraiment ; sans bar ni livraisons, il fallait les supprimer après coup (C06-193).
 */
export async function loadDuerpTemplate(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  units: readonly string[] = DUERP_TEMPLATE.map((t) => t.unit),
) {
  assertPermission(ctx, "compliance.manage");
  const template = DUERP_TEMPLATE.filter((t) => units.includes(t.unit));
  if (!template.length) throw new ComplianceError("Cochez au moins une unité de travail.");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const risks = await fillEmptyDuerp(
      ctx,
      est.id,
      template.map((t) => ({ name: t.unit, description: t.description, risks: t.risks })),
      true,
      tx,
    );
    await audit(tx, ctx, "duerp.template_load", "establishment", est.id, null, { units: template.length, risks });
    return { units: template.length, risks };
  });
}

/** Unités et risques sans cotation, écrits dans un document unique encore vide. */
async function fillEmptyDuerp(
  ctx: AccessContext,
  establishmentId: string,
  units: readonly {
    name: string;
    description: string | null;
    risks: readonly { hazard: string; situation: string }[];
  }[],
  fromTemplate: boolean,
  tx: Tx,
): Promise<number> {
  await unSeulGeste(tx, `duerp-modele:${establishmentId}`);
  const [some] = await tx
    .select({ id: U.id })
    .from(U)
    .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, establishmentId), isNull(U.archivedAt)))
    .limit(1);
  if (some)
    throw new ComplianceError(
      fromTemplate
        ? "Le DUERP contient déjà des unités de travail : le modèle ne se charge que sur un DUERP vide."
        : "Ce document unique contient déjà des lieux de travail : la copie ne se fait que dans un document vide.",
    );
  let risks = 0;
  for (const [i, t] of units.entries()) {
    const [u] = await tx
      .insert(U)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        name: t.name,
        description: t.description,
        position: i,
      })
      .returning();
    if (!t.risks.length) continue;
    await tx.insert(R).values(
      t.risks.map((r) => ({
        organizationId: ctx.organizationId,
        establishmentId,
        unitId: u!.id,
        hazard: r.hazard,
        situation: r.situation,
        fromTemplate,
      })),
    );
    risks += t.risks.length;
  }
  return risks;
}

/** Autres restaurants dont le document unique peut servir de départ : ceux de la personne, avec au moins un risque. */
export async function duerpSources(
  ctx: AccessContext,
  establishments: readonly { id: string; name: string }[],
  dbx: DB = defaultDb,
): Promise<{ id: string; name: string; risks: number }[]> {
  assertPermission(ctx, "compliance.manage");
  if (!establishments.length) return [];
  for (const e of establishments) await requireEstablishment(ctx, e.id, dbx);
  const rows = await dbx
    .select({ id: R.establishmentId, risks: sql<number>`count(*)::int` })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(
          R.establishmentId,
          establishments.map((e) => e.id),
        ),
        isNull(R.archivedAt),
      ),
    )
    .groupBy(R.establishmentId);
  return establishments.flatMap((e) => {
    const risks = rows.find((r) => r.id === e.id)?.risks ?? 0;
    return risks ? [{ id: e.id, name: e.name, risks }] : [];
  });
}

/**
 * Reprend les unités et les risques d'un autre restaurant : le deuxième repartait du modèle, sans ce qui avait été ajouté au
 * premier (C06-196). Ni notes, ni mesures, ni actions : elles se décident sur place.
 */
export async function copyDuerp(ctx: AccessContext, fromId: string, toId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const from = await requireEstablishment(ctx, fromId, dbx);
  const to = await requireEstablishment(ctx, toId, dbx);
  if (from.id === to.id) throw new ComplianceError("Choisissez un autre restaurant.");
  return dbx.transaction(async (tx) => {
    const { units } = await getDuerp(ctx, from.id, tx as unknown as DB);
    if (!units.some((u) => u.risks.length))
      throw new ComplianceError("Le document unique de ce restaurant ne contient aucun risque.");
    const risks = await fillEmptyDuerp(ctx, to.id, units, false, tx);
    await audit(tx, ctx, "duerp.copy", "establishment", to.id, null, { from: from.name, units: units.length, risks });
    return { units: units.length, risks };
  });
}
