import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { PACK_CODES, isPackCode, normalizePacks, type PackCode } from "@/lib/modules/packs";
import { writeAudit } from "@/lib/services/core/audit";
import { isLive } from "@/lib/billing/state";
import { DomainError } from "@/lib/errors";

export class ModulePacksError extends DomainError {}

/** Packs choisis par l'organisation (tous pour un compte d'avant v0.194). */
export async function getModulePacks(ctx: AccessContext, dbx: DB = defaultDb): Promise<PackCode[]> {
  const [o] = await dbx
    .select({ p: schema.organizations.modulePacks })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return normalizePacks(o?.p);
}

/** Change les packs de l'organisation (direction : structure.manage). Au moins un pack ; tracé dans l'audit. */
export async function setModulePacks(
  ctx: AccessContext,
  packs: readonly string[],
  dbx: DB = defaultDb,
): Promise<PackCode[]> {
  assertPermission(ctx, "structure.manage");
  const next = PACK_CODES.filter((c) => packs.includes(c));
  if (!next.length || packs.some((p) => !isPackCode(p)))
    throw new ModulePacksError("Choisissez au moins un module : HACCP, RH & Planning, Achats, Marketing ou Finance.");
  return dbx.transaction(async (tx) => {
    // Abonnement payé : changer de modules change le prix, donc seulement depuis la page Abonnement. Pendant la période
    // gratuite, tous les modules restent offerts.
    const [billing] = await tx
      .select({ status: schema.billingAccounts.status })
      .from(schema.billingAccounts)
      .where(eq(schema.billingAccounts.organizationId, ctx.organizationId));
    if (isLive(billing?.status) && billing?.status !== "trialing")
      throw new ModulePacksError("Vos modules se changent dans Réglages › Abonnement, avec le nouveau prix affiché.");
    const [before] = await tx
      .select({ p: schema.organizations.modulePacks })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId));
    await tx
      .update(schema.organizations)
      .set({ modulePacks: [...next], modulesChosenAt: new Date() })
      .where(eq(schema.organizations.id, ctx.organizationId));
    // Achats ajouté (v0.336) : départ vide, le restaurant crée lui-même ses fournisseurs, produits et prix.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "organization.module_packs",
      entityType: "organization",
      entityId: ctx.organizationId,
      before: { packs: normalizePacks(before?.p) },
      after: { packs: next },
    });
    return next;
  });
}

/**
 * Résumé montré sur l'écran de choix des modules (v0.348) : la société et le premier établissement enregistrés à l'inscription,
 * et ce qui a été rempli (depuis le SIRET ou à la main). Lecture seule, organisation courante uniquement.
 */
export async function chooserSummary(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ companyName: string; establishmentName: string | null; address: string | null; filled: string[] }> {
  const C = schema.companies,
    E = schema.establishments;
  const [c] = await dbx.select().from(C).where(eq(C.organizationId, ctx.organizationId)).orderBy(C.createdAt).limit(1);
  const ests = await dbx
    .select()
    .from(E)
    .where(eq(E.organizationId, ctx.organizationId))
    .orderBy(E.createdAt)
    .limit(20);
  const e = ests.find((x) => ctx.establishmentIds === null || ctx.establishmentIds.includes(x.id)) ?? null;
  const filled = [
    e?.siret ? "SIRET" : null,
    c?.vatNumber ? "TVA intracommunautaire" : null,
    e?.apeCode ? "code APE" : null,
    e?.idcc ? "convention collective" : null,
    c?.hrSettings?.representativeName ? "mentions employeur" : null,
  ].filter((x): x is string => !!x);
  const address = e
    ? [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null
    : null;
  return { companyName: c?.legalName ?? "Votre société", establishmentName: e?.name ?? null, address, filled };
}
