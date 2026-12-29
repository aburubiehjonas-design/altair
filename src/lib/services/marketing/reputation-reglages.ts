import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { googleReviewUri, establishmentConnection } from "@/lib/services/marketing/google-connection";
import { garder } from "@/lib/web/saisie-fusion";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { httpsUrl } from "@/lib/services/marketing/reputation-commun";

export async function getSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [s] = await dbx
    .select(sansFichiers(schema.reputationSettings))
    .from(schema.reputationSettings)
    .where(eq(schema.reputationSettings.establishmentId, establishmentId));
  // Fiche Google reliée : son lien « laisser un avis » est repris tel quel (v0.303) ; le lien collé à la main sert sinon.
  const googleReviewUrl = googleReviewUri(await establishmentConnection(ctx.organizationId, establishmentId, dbx));
  return {
    reviewUrl: googleReviewUrl ?? s?.reviewUrl ?? null,
    googleReviewUrl,
    manualReviewUrl: s?.reviewUrl ?? null,
    signature: s?.signature ?? null,
  };
}

export async function saveSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: {
    reviewUrl?: string | null;
    signature?: string | null;
    /** Champs que la personne n'a pas touchés : la valeur enregistrée entre-temps par un collègue est gardée. */
    inchanges?: ReadonlySet<string>;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const saisie = z
    .object({
      reviewUrl: httpsUrl,
      signature: z
        .string()
        .trim()
        .max(200, "Signature trop longue : 200 caractères au plus.")
        .optional()
        .nullable()
        .transform((x) => x || null),
    })
    .parse(input);
  await dbx.transaction(async (tx) => {
    const T = schema.reputationSettings;
    const [cur] = await tx
      .select({ reviewUrl: T.reviewUrl, signature: T.signature })
      .from(T)
      .where(and(eq(T.establishmentId, establishmentId), eq(T.organizationId, ctx.organizationId)))
      .for("update");
    const v = garder(saisie, cur, input.inchanges ?? new Set());
    await tx
      .insert(schema.reputationSettings)
      .values({ establishmentId, organizationId: ctx.organizationId, ...v, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: schema.reputationSettings.establishmentId,
        set: { ...v, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.settings",
      entityType: "establishment",
      entityId: establishmentId,
      after: v,
    });
  });
}
