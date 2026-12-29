/**
 * Contrôles qualité par plat (v0.162) : au passe, le chef ou un cuisinier pèse l'assiette, juge le dressage (photo
 * facultative) et ALTAIR dit tout seul si la portion respecte le poids de la fiche technique (tolérance de 5 % par défaut).
 * - Saisie : haccp.record (comptes cuisine et tablette HACCP compris) ; cibles par plat : recipes.manage.
 * - Jamais modifié ni supprimé, seulement annulé avec un motif (haccp.manage) ; la cible est recopiée au moment du contrôle (la fiche peut changer ensuite).
 */
import { garder } from "@/lib/web/saisie-fusion";
import { rangerParNom } from "@/lib/format/ordre";
import { and, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { checkConform, weightVerdict } from "@/lib/quality/dish";
import { motifSaisi } from "@/lib/format/motif";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";
import { DomainError } from "@/lib/errors";

export class QualityError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optInt = (min: number, max: number, msg: string) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(min, msg).max(max, msg)], { message: msg })
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));
const yesNo = z.enum(["oui", "non"], { message: "Répondez oui ou non" }).transform((v) => v === "oui");

export const dishCheckSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  recipeId: z.string().uuid("Plat obligatoire"),
  weightG: optInt(1, 20000, "Poids entre 1 et 20 000 g, sans virgule"),
  platingOk: yesNo,
  temperatureOk: z
    .enum(["oui", "non", ""])
    .optional()
    .nullable()
    .transform((v) => (v === "oui" ? true : v === "non" ? false : null)),
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
});

async function loadRecipe(ctx: AccessContext, recipeId: string, dbx: DB) {
  const r = schema.recipes;
  const [row] = await dbx
    .select({
      id: r.id,
      name: r.name,
      portionWeightG: r.portionWeightG,
      tolerancePct: r.qualityTolerancePct,
      platingStandard: r.platingStandard,
    })
    .from(r)
    .where(and(eq(r.id, recipeId), eq(r.organizationId, ctx.organizationId), isNull(r.archivedAt)));
  if (!row) throw new QualityError("Plat introuvable.", { code: "introuvable" });
  return row;
}

/** Enregistre un contrôle au passe ; renvoie le verdict calculé. */
export async function recordDishCheck(
  ctx: AccessContext,
  input: z.input<typeof dishCheckSchema>,
  photo: Uint8Array | null = null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const d = dishCheckSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const recipe = await loadRecipe(ctx, d.recipeId, dbx);
  if (!d.platingOk && !d.comment) throw new QualityError("Dressage non conforme : indiquez ce qui ne va pas.");
  // C01-357 : une assiette servie trop froide restait au registre sans un mot sur ce qui a été fait.
  if (d.temperatureOk === false && !d.comment)
    throw new QualityError("Température non conforme : indiquez ce qui a été fait (plat réchauffé, refait…).");
  const w = weightVerdict(d.weightG, recipe.portionWeightG, recipe.tolerancePct);
  const conform = checkConform({ verdict: w.verdict, platingOk: d.platingOk, temperatureOk: d.temperatureOk });
  const p = proofPhoto(photo);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.dishQualityChecks)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        recipeId: d.recipeId,
        checkedAt: now,
        checkedBy: ctx.userId,
        weightG: d.weightG,
        targetWeightG: recipe.portionWeightG,
        tolerancePct: recipe.tolerancePct,
        platingOk: d.platingOk,
        temperatureOk: d.temperatureOk,
        conform,
        comment: d.comment,
        photo: p?.data ?? null,
        photoMime: p?.mime ?? null,
      })
      .returning({ id: schema.dishQualityChecks.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dish_quality.record",
      entityType: "dish_quality_check",
      entityId: row!.id,
      after: { ...d, verdict: w.verdict, conform, photo: !!p },
    });
    return { id: row!.id, conform, ...w, recipeName: recipe.name };
  });
}

/** C01-360 : une assiette mal saisie faussait la régularité du plat pendant 30 jours. Elle reste visible avec le motif. */
export async function cancelDishCheck(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new QualityError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new QualityError("Contrôle introuvable.", { code: "introuvable" });
  const q = schema.dishQualityChecks;
  const [row] = await dbx
    .select({ establishmentId: q.establishmentId })
    .from(q)
    .where(and(eq(q.id, id), eq(q.organizationId, ctx.organizationId)));
  if (!row) throw new QualityError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(q)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(q.id, id), eq(q.organizationId, ctx.organizationId), isNull(q.cancelledAt)))
      .returning({ id: q.id });
    if (!done) throw new QualityError("Contrôle déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dish_quality.cancel",
      entityType: "dish_quality_check",
      entityId: id,
      after: { reason: why },
    });
  });
}

/** Contrôles d'une période (jours de Paris inclus), les plus récents d'abord. */
export async function listDishChecks(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const q = schema.dishQualityChecks,
    r = schema.recipes,
    u = schema.users;
  return (
    dbx
      .select({
        id: q.id,
        recipeId: q.recipeId,
        recipeName: r.name,
        checkedAt: q.checkedAt,
        by: u.displayName,
        weightG: q.weightG,
        targetWeightG: q.targetWeightG,
        tolerancePct: q.tolerancePct,
        platingOk: q.platingOk,
        temperatureOk: q.temperatureOk,
        conform: q.conform,
        comment: q.comment,
        hasPhoto: sql<boolean>`${q.photo} IS NOT NULL`,
        cancelledAt: q.cancelledAt,
        cancelReason: q.cancelReason,
      })
      .from(q)
      .innerJoin(r, eq(r.id, q.recipeId))
      .innerJoin(u, eq(u.id, q.checkedBy))
      .where(
        and(
          eq(q.organizationId, ctx.organizationId),
          eq(q.establishmentId, establishmentId),
          sql`(${q.checkedAt} AT TIME ZONE 'Europe/Paris')::date BETWEEN ${from}::date AND ${to}::date`,
        ),
      )
      .orderBy(desc(q.checkedAt))
      // Lu en entier pour la régularité par plat (C01-210) : 1 000 lignes coupaient le mois au-delà de 33 contrôles par jour.
      .limit(20_000)
  );
}

/** Par plat sur la période, contrôles annulés exclus : nombre de contrôles, conformes, portions trop légères ou trop lourdes, écart moyen (g, entier). */
export function dishStats(checks: Awaited<ReturnType<typeof listDishChecks>>) {
  const by = new Map<
    string,
    {
      recipeId: string;
      recipeName: string;
      count: number;
      conform: number;
      light: number;
      heavy: number;
      platingKo: number;
      temperatureKo: number;
      deltaSum: number;
      weighed: number;
    }
  >();
  for (const c of checks) {
    if (c.cancelledAt) continue;
    const s = by.get(c.recipeId) ?? {
      recipeId: c.recipeId,
      recipeName: c.recipeName,
      count: 0,
      conform: 0,
      light: 0,
      heavy: 0,
      platingKo: 0,
      temperatureKo: 0,
      deltaSum: 0,
      weighed: 0,
    };
    s.count++;
    if (c.conform) s.conform++;
    if (!c.platingOk) s.platingKo++;
    if (c.temperatureOk === false) s.temperatureKo++;
    const w = weightVerdict(c.weightG, c.targetWeightG, c.tolerancePct);
    if (w.verdict === "trop_leger") s.light++;
    if (w.verdict === "trop_lourd") s.heavy++;
    if (w.deltaG !== null) {
      s.deltaSum += w.deltaG;
      s.weighed++;
    }
    by.set(c.recipeId, s);
  }
  return [...by.values()]
    .map((s) => ({ ...s, avgDeltaG: s.weighed ? Math.round(s.deltaSum / s.weighed) : null }))
    .sort((a, b) => a.conform / a.count - b.conform / b.count || b.count - a.count);
}

/** Plats proposés au passe (fiches actives, hors préparations de base) avec leur cible. */
export async function dishTargets(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  const r = schema.recipes;
  return dbx
    .select({
      id: r.id,
      name: r.name,
      course: r.course,
      portionWeightG: r.portionWeightG,
      tolerancePct: r.qualityTolerancePct,
      platingStandard: r.platingStandard,
    })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        isNull(r.archivedAt),
        notInArray(r.course, ["preparation", "boisson"]),
      ),
    )
    .orderBy(r.name)
    .then((l) => rangerParNom(l, (x) => x.name));
}

export const dishTargetSchema = z.object({
  recipeId: z.string().uuid("Plat invalide"),
  portionWeightG: optInt(1, 20000, "Poids entre 1 et 20 000 g, sans virgule"),
  tolerancePct: optInt(1, 50, "Tolérance entre 1 et 50 %, sans virgule"),
  platingStandard: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/** Poids de portion, tolérance et dressage attendu d'un plat (fiche technique). */
export async function setDishTarget(
  ctx: AccessContext,
  input: z.input<typeof dishTargetSchema>,
  dbx: DB = defaultDb,
  /** Champs que la personne n'a pas touchés : ils gardent ce qu'un collègue y a mis entre-temps (C07-250). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "recipes.manage");
  const saisie = dishTargetSchema.parse(input);
  await dbx.transaction(async (tx) => {
    // Lue sous verrou : deux enregistrements au même instant se suivent, le second voit ce que le premier a écrit (C07-261).
    await tx
      .select({ id: schema.recipes.id })
      .from(schema.recipes)
      .where(and(eq(schema.recipes.id, saisie.recipeId), eq(schema.recipes.organizationId, ctx.organizationId)))
      .for("no key update");
    const before = await loadRecipe(ctx, saisie.recipeId, tx);
    const d = garder(saisie, before, untouched);
    await tx
      .update(schema.recipes)
      .set({
        portionWeightG: d.portionWeightG,
        qualityTolerancePct: d.tolerancePct,
        platingStandard: d.platingStandard,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.recipes.id, d.recipeId), eq(schema.recipes.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dish_quality.target",
      entityType: "recipe",
      entityId: d.recipeId,
      before: {
        portionWeightG: before.portionWeightG,
        tolerancePct: before.tolerancePct,
        platingStandard: before.platingStandard,
      },
      after: d,
    });
  });
}

export async function readDishPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(id)) throw new QualityError("Photo introuvable.", { code: "introuvable" });
  const q = schema.dishQualityChecks;
  const [r] = await dbx
    .select({ establishmentId: q.establishmentId, photo: q.photo, mime: q.photoMime })
    .from(q)
    .where(and(eq(q.id, id), eq(q.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new QualityError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}
