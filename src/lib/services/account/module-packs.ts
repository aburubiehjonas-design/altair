import { eq } from "drizzle-orm";
import { parAffichage } from "@/lib/cache/par-affichage";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { PACK_CODES, isPackCode, normalizePacks, type PackCode } from "@/lib/modules/packs";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class ModulePacksError extends DomainError {}

/** Packs choisis par l'organisation (tous pour un compte d'avant v0.194). */
export async function getModulePacks(ctx: AccessContext, dbx: DB = defaultDb): Promise<PackCode[]> {
  // Relu cinq fois pour un seul accueil (C08-220).
  const packs = await parAffichage(dbx, ["packs", ctx.organizationId], async () => {
    const [o] = await dbx
      .select({ p: schema.organizations.modulePacks })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId));
    return normalizePacks(o?.p);
  });
  return [...packs];
}

/**
 * Ce qu'il faut ranger quand un module masqué revient. Finance : les factures payées entre-temps sont classées sans e-mail,
 * comme à la première activation. Sinon les fournisseurs recevaient d'un coup des avis de paiement vieux de plusieurs mois
 * (C07-184).
 */
export async function modulesDeRetour(
  tx: Pick<DB, "update">,
  organizationId: string,
  avant: readonly PackCode[],
  apres: readonly PackCode[],
): Promise<void> {
  if (avant.includes("finance") || !apres.includes("finance")) return;
  const T = schema.supplierPaymentNoticeSettings;
  await tx.update(T).set({ baselineEstablishments: [] }).where(eq(T.organizationId, organizationId));
}

/**
 * Change les packs de l'organisation (direction : structure.manage). Au moins un pack ; tracé dans l'audit.
 * `vus` : modules cochés à l'ouverture de la page. Seules les cases touchées changent alors, et un module qu'une autre
 * personne vient d'activer n'est pas coupé pour toute l'équipe (C07-095).
 */
export async function setModulePacks(
  ctx: AccessContext,
  packs: readonly string[],
  dbx: DB = defaultDb,
  vus: readonly string[] | null = null,
): Promise<PackCode[]> {
  assertPermission(ctx, "structure.manage");
  await requireAllEstablishments(ctx, dbx);
  const coches = PACK_CODES.filter((c) => packs.includes(c));
  if (!coches.length || packs.some((p) => !isPackCode(p)))
    throw new ModulePacksError("Choisissez au moins un module : HACCP, RH & Planning, Achats, Marketing ou Finance.");
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({ p: schema.organizations.modulePacks })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId))
      .for("no key update");
    const actuels = normalizePacks(before?.p);
    const next = vus
      ? PACK_CODES.filter((c) => (vus.includes(c) === packs.includes(c) ? actuels.includes(c) : packs.includes(c)))
      : coches;
    if (!next.length)
      throw new ModulePacksError(
        "Une autre personne vient de changer les modules : rechargez la page, puis choisissez.",
      );
    await tx
      .update(schema.organizations)
      .set({ modulePacks: [...next], modulesChosenAt: new Date() })
      .where(eq(schema.organizations.id, ctx.organizationId));
    await modulesDeRetour(tx, ctx.organizationId, actuels, next);
    // Achats ajouté (v0.336) : départ vide, le restaurant crée lui-même ses fournisseurs, produits et prix.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "organization.module_packs",
      entityType: "organization",
      entityId: ctx.organizationId,
      before: { packs: actuels },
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
