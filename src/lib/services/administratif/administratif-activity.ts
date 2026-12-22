/** Activité du restaurant (v0.793) : type et réponses oui / non qui décident des contrôles et pièces sans objet. */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { ESTABLISHMENT_KINDS } from "@/lib/compliance/rules";
import { getRegulatoryProfile, saveRegulatoryProfile } from "@/lib/services/compliance/compliance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";

const answer = z.enum(["oui", "non", ""]).transform((v) => (v === "oui" ? true : v === "non" ? false : null));
export const activitySchema = z.object({
  kind: z.enum(ESTABLISHMENT_KINDS, { message: "Type d'établissement invalide" }),
  terrace: answer,
  alcohol: answer,
  music: answer,
  cameras: answer,
  fryer: answer,
});

export async function saveActivity(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof activitySchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const d = activitySchema.parse(input);
  const { profile } = await getRegulatoryProfile(ctx, est.id, todayParis(), dbx);
  // La licence précise se choisit ailleurs : « non » l'écarte, « oui » garde celle déjà connue.
  const known = profile?.alcoholLicence && profile.alcoholLicence !== "aucune" ? profile.alcoholLicence : null;
  const alcoholLicence = d.alcohol === false ? "aucune" : d.alcohol ? (known ?? "inconnue") : null;
  await saveRegulatoryProfile(
    ctx,
    est.id,
    {
      ...(profile ?? {}),
      terrace: d.terrace,
      music: d.music,
      cameras: d.cameras,
      fryer: d.fryer,
      alcoholLicence,
    } as Parameters<typeof saveRegulatoryProfile>[2],
    dbx,
  );
  if (d.kind !== est.kind && hasPermission(ctx, "structure.manage"))
    await dbx.transaction(async (tx) => {
      await tx
        .update(schema.establishments)
        .set({ kind: d.kind })
        .where(and(eq(schema.establishments.id, est.id), eq(schema.establishments.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "establishment.update",
        entityType: "establishment",
        entityId: est.id,
        before: { kind: est.kind },
        after: { kind: d.kind },
      });
    });
}
