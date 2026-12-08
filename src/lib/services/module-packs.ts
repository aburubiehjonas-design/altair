import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { PACK_CODES, isPackCode, normalizePacks, type PackCode } from "@/lib/modules/packs";
import { writeAudit } from "./audit";
import { seedOrganizationCatalog } from "./platform-catalog";

export class ModulePacksError extends Error {}

/** Packs choisis par l'organisation (tous pour un compte d'avant v0.194). */
export async function getModulePacks(ctx: AccessContext, dbx: DB = defaultDb): Promise<PackCode[]> {
  const [o] = await dbx.select({ p: schema.organizations.modulePacks }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
  return normalizePacks(o?.p);
}

/** Change les packs de l'organisation (direction : structure.manage). Au moins un pack ; tracé dans l'audit. */
export async function setModulePacks(ctx: AccessContext, packs: readonly string[], dbx: DB = defaultDb): Promise<PackCode[]> {
  assertPermission(ctx, "structure.manage");
  const next = PACK_CODES.filter((c) => packs.includes(c));
  if (!next.length || packs.some((p) => !isPackCode(p))) throw new ModulePacksError("Choisissez au moins un module : HACCP, RH & Planning, Achats ou Marketing.");
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select({ p: schema.organizations.modulePacks }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
    await tx.update(schema.organizations).set({ modulePacks: [...next] }).where(eq(schema.organizations.id, ctx.organizationId));
    // Achats ajouté : produits de départ de la base Achats commune (v0.226).
    if (next.includes("achats") && !normalizePacks(before?.p).includes("achats")) await seedOrganizationCatalog(tx, ctx.organizationId, ctx.userId);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "organization.module_packs", entityType: "organization", entityId: ctx.organizationId, before: { packs: normalizePacks(before?.p) }, after: { packs: next } });
    return next;
  });
}
