import { rangerParNom } from "@/lib/format/ordre";
import { parAffichage } from "@/lib/cache/par-affichage";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { fusionner } from "@/lib/web/saisie-fusion";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { isValidIdcc, isValidSiren, siretHorsSiren, vatError } from "@/lib/structure/identifiers";
import { apeField, siretField } from "@/lib/structure/identifiers-champs";
import { moveMark } from "@/lib/services/compliance/demenagement";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment, requireWholeCompany } from "@/lib/services/core/scope";
import { canDeleteHolding } from "@/lib/services/account/structure-deletion-rights";
import { DomainError, NotFoundError } from "@/lib/errors";
import { toDecimal } from "@/lib/finance";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { codePostalSerre, contactInputError } from "@/lib/contact";
import { typedNumber } from "@/lib/format/nombre-saisi";

export async function getOrganization(ctx: AccessContext, dbx: DB = defaultDb) {
  return parAffichage(dbx, ["organisation", ctx.organizationId], async () => {
    const [o] = await dbx.select().from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
    return o ?? null;
  });
}

/**
 * Établissements visibles par l'utilisateur (filtrés par tenant ET par périmètre). Lus une fois par affichage : le cadre des
 * pages, l'accueil et chaque module les redemandaient, sept fois pour une seule page (C08-220).
 */
export async function listEstablishments(ctx: AccessContext, dbx: DB = defaultDb) {
  const scope = ctx.establishmentIds === null ? ["tous"] : ["choisis", ...[...ctx.establishmentIds].sort()];
  return [
    ...(await parAffichage(dbx, ["établissements", ctx.organizationId, ...scope], () => readEstablishments(ctx, dbx))),
  ];
}
async function readEstablishments(ctx: AccessContext, dbx: DB) {
  const where =
    ctx.establishmentIds === null
      ? eq(schema.establishments.organizationId, ctx.organizationId)
      : and(
          eq(schema.establishments.organizationId, ctx.organizationId),
          inArray(
            schema.establishments.id,
            ctx.establishmentIds.length ? [...ctx.establishmentIds] : ["00000000-0000-0000-0000-000000000000"],
          ),
        );
  const lignes = await dbx
    .select({ e: schema.establishments, companyName: schema.companies.legalName })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(where)
    .orderBy(schema.establishments.name);
  return rangerParNom(lignes, (l) => l.e.name);
}

/**
 * Sociétés visibles (audit Réglages RG-01, 16/12/2026) : un accès limité à certains établissements ne voit que les sociétés
 * qui les exploitent, et aucune participation du groupe ; l'accès à tous les établissements voit tout.
 */
export async function listCompanies(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.view");
  const all = await dbx
    .select()
    .from(schema.companies)
    .where(eq(schema.companies.organizationId, ctx.organizationId))
    .orderBy(schema.companies.legalName);
  if (ctx.establishmentIds !== null) {
    const mine = new Set(await scopedCompanyIds(ctx, dbx));
    return {
      companies: all.filter((c) => mine.has(c.id)),
      holdings: [] as (typeof schema.companyHoldings.$inferSelect)[],
    };
  }
  const holdings = await dbx
    .select()
    .from(schema.companyHoldings)
    .where(eq(schema.companyHoldings.organizationId, ctx.organizationId))
    .orderBy(schema.companyHoldings.createdAt, schema.companyHoldings.id);
  return { companies: all, holdings };
}

/** Sociétés qui exploitent les établissements du périmètre de l'utilisateur (accès limité). */
async function scopedCompanyIds(ctx: AccessContext, dbx: DB): Promise<string[]> {
  if (!ctx.establishmentIds?.length) return [];
  const rows = await dbx
    .select({ c: schema.establishments.companyId })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        inArray(schema.establishments.id, [...ctx.establishmentIds]),
      ),
    );
  return [...new Set(rows.map((r) => r.c))];
}

/** Une action sur le groupe (participations) demande l'accès à tous les établissements. */
function assertWholeGroup(ctx: AccessContext) {
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("structure.manage");
}

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const companySchema = z.object({
  legalName: z.string().trim().min(2, "Raison sociale obligatoire").max(160),
  legalForm: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => v || null),
  siren: z
    .string()
    .optional()
    .transform((v) => (v ?? "").replace(/\s/g, "") || null)
    .refine((v) => v === null || /^\d{9}$/.test(v), "Le SIREN doit comporter 9 chiffres"),
  /** TVA intracommunautaire (v0.282, remplie depuis le SIRET). */
  vatNumber: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").replace(/\s/g, "").toUpperCase() || null)
    .refine(
      (v) => v === null || /^[A-Z]{2}[0-9A-Z]{2,13}$/.test(v),
      "Numéro de TVA intracommunautaire invalide (ex. FR12345678901)",
    ),
  /** Représentant légal et siège : rangés dans les mentions employeur de la société (hrSettings). */
  representativeName: optText(120),
  representativeTitle: optText(80),
  registeredAddress: optText(200),
  isHolding: z.boolean().default(false),
});

/** Fusionne représentant et siège dans les mentions employeur existantes (un champ vidé est retiré). */
function mergeHr(
  prev: (typeof schema.companies.$inferSelect)["hrSettings"],
  v: { representativeName: string | null; representativeTitle: string | null; registeredAddress: string | null },
) {
  const hr = { ...(prev ?? {}) } as Record<string, unknown>;
  for (const [k, x] of Object.entries(v)) {
    if (x === null) delete hr[k];
    else hr[k] = x;
  }
  return hr as NonNullable<typeof prev>;
}

/** Saisie refusée avec une explication (SIREN déjà utilisé, participations impossibles). */
export class StructureError extends DomainError {
  constructor(message: string) {
    super(message);
    this.name = "StructureError";
  }
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * SIREN d'une société (audit 360° C07-005) : clé de Luhn, et une seule fiche par SIREN dans le compte. Appelé seulement
 * quand le SIREN est nouveau ou changé : une fiche ancienne reste modifiable telle quelle.
 */
async function assertUsableSiren(tx: Tx, organizationId: string, siren: string, exceptId: string | null) {
  if (!isValidSiren(siren))
    throw new StructureError("SIREN invalide : la clé de contrôle ne correspond pas (vérifiez une faute de frappe).");
  // Deux fiches créées au même instant : la seconde attend et voit la première (C13-127).
  await unSeulGeste(tx, `siren:${organizationId}`);
  const C = schema.companies;
  const [twin] = await tx
    .select({ name: C.legalName })
    .from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.siren, siren), ...(exceptId ? [ne(C.id, exceptId)] : [])))
    .limit(1);
  if (twin) throw new StructureError(`Ce SIREN est déjà celui de « ${twin.name} » : modifiez plutôt sa fiche.`);
}

/** Clé du numéro de TVA (C07-108), seulement quand il est nouveau ou changé : une fiche ancienne reste modifiable. */
function assertUsableVat(vat: string | null) {
  const problem = vatError(vat);
  if (problem) throw new StructureError(problem);
}

export async function createCompany(ctx: AccessContext, input: z.input<typeof companySchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  // C07-002 : un accès limité à certains restaurants ne verrait pas la société qu'il vient de créer.
  assertWholeGroup(ctx);
  const { representativeName, representativeTitle, registeredAddress, ...data } = companySchema.parse(input);
  const hrSettings = mergeHr(null, { representativeName, representativeTitle, registeredAddress });
  assertUsableVat(data.vatNumber);
  return dbx.transaction(async (tx) => {
    if (data.siren) await assertUsableSiren(tx, ctx.organizationId, data.siren, null);
    const [c] = await tx
      .insert(schema.companies)
      .values({
        ...data,
        hrSettings: Object.keys(hrSettings).length ? hrSettings : null,
        organizationId: ctx.organizationId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "company.create",
      entityType: "company",
      entityId: c!.id,
      after: c,
    });
    return c!;
  });
}

/** Modifier la fiche d'une société (v0.282) : raison sociale, forme, SIREN, TVA, représentant, siège. `isHolding` absent : inchangé. */
export async function updateCompany(
  ctx: AccessContext,
  companyId: string,
  input: z.input<typeof companySchema>,
  dbx: DB = defaultDb,
  /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps (C07-017). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "structure.manage");
  const C = schema.companies;
  if (ctx.establishmentIds !== null && !(await scopedCompanyIds(ctx, dbx)).includes(companyId))
    throw new NotFoundError("Société introuvable.");
  await requireWholeCompany(ctx, companyId, dbx);
  return dbx.transaction(async (tx) => {
    const [prev] = await tx
      .select()
      .from(C)
      .where(and(eq(C.id, companyId), eq(C.organizationId, ctx.organizationId)))
      .for("no key update");
    if (!prev) throw new NotFoundError("Société introuvable.");
    const { representativeName, representativeTitle, registeredAddress, ...data } = companySchema.parse({
      ...fusionner(
        input,
        {
          legalName: prev.legalName,
          legalForm: prev.legalForm,
          siren: prev.siren,
          vatNumber: prev.vatNumber,
          representativeName: prev.hrSettings?.representativeName,
          representativeTitle: prev.hrSettings?.representativeTitle,
          registeredAddress: prev.hrSettings?.registeredAddress,
        },
        untouched,
      ),
      isHolding: input.isHolding === undefined || untouched.has("isHolding") ? prev.isHolding : input.isHolding,
    });
    const hrSettings = mergeHr(prev.hrSettings, { representativeName, representativeTitle, registeredAddress });
    if (data.siren && data.siren !== prev.siren) await assertUsableSiren(tx, ctx.organizationId, data.siren, companyId);
    if (data.vatNumber !== prev.vatNumber) assertUsableVat(data.vatNumber);
    const [c] = await tx
      .update(C)
      .set({ ...data, hrSettings })
      .where(and(eq(C.id, companyId), eq(C.organizationId, ctx.organizationId)))
      .returning();
    // Le compte prend le nom de la société à l'inscription : renommée, elle laissait l'ancien nom en haut du menu, dans le
    // profil et dans les e-mails d'invitation (C07-206). Un compte nommé autrement (groupe) garde son nom.
    const O = schema.organizations;
    const [compte] =
      c!.legalName === prev.legalName || ctx.establishmentIds !== null
        ? []
        : await tx
            .update(O)
            .set({ name: c!.legalName })
            .where(and(eq(O.id, ctx.organizationId), eq(O.name, prev.legalName)))
            .returning({ name: O.name });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "company.update",
      entityType: "company",
      entityId: companyId,
      before: {
        legalName: prev.legalName,
        legalForm: prev.legalForm,
        siren: prev.siren,
        vatNumber: prev.vatNumber,
        isHolding: prev.isHolding,
        hrSettings: prev.hrSettings,
        ...(compte ? { accountName: prev.legalName } : {}),
      },
      after: {
        legalName: c!.legalName,
        legalForm: c!.legalForm,
        siren: c!.siren,
        vatNumber: c!.vatNumber,
        isHolding: c!.isHolding,
        hrSettings: c!.hrSettings,
        ...(compte ? { accountName: compte.name } : {}),
      },
    });
    return c!;
  });
}

export const establishmentSchema = z.object({
  companyId: z.string().uuid("Société invalide"),
  name: z.string().trim().min(2, "Nom obligatoire").max(120),
  kind: z.enum(["restaurant", "brasserie", "rapide", "cafe", "bar", "autre"]).default("restaurant"),
  addressLine: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((v) => v || null),
  postalCode: z
    .string()
    .trim()
    .max(10)
    .optional()
    .transform((v) => codePostalSerre(v) || null),
  city: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => v || null),
  siret: siretField,
  apeCode: apeField,
  /** IDCC à 4 chiffres choisi par le restaurateur (à confirmer avec l'expert-comptable). */
  idcc: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").trim() || null)
    .refine(
      (v) => v === null || isValidIdcc(v),
      "Convention collective : le numéro IDCC compte 4 chiffres (ex. 1979).",
    ),
  /** Coordonnées de l'établissement (v0.348) : e-mail et téléphone, saisis à l'inscription ou ici. */
  contactEmail: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").trim().toLowerCase() || null)
    .refine((v) => v === null || estAdresseMail(v), "E-mail de l'établissement invalide."),
  contactPhone: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").trim() || null)
    .refine((v) => v === null || /^\+?[\d\s.()-]{6,25}$/.test(v), "Téléphone de l'établissement invalide."),
});

/** « -5 » ou « abc » partait dans les contrats et la déclaration d'embauche (C07-253). Une ancienne valeur ne bloque pas. */
function assertUsablePostalCode(postalCode: string | null | undefined, before: string | null) {
  const problem = contactInputError({ postalCode }, { postalCode: before });
  if (problem) throw new StructureError(problem);
}

export async function createEstablishment(
  ctx: AccessContext,
  input: z.input<typeof establishmentSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "structure.manage");
  const data = establishmentSchema.parse(input);
  assertUsablePostalCode(data.postalCode, null);
  const [company] = await dbx
    .select()
    .from(schema.companies)
    .where(and(eq(schema.companies.id, data.companyId), eq(schema.companies.organizationId, ctx.organizationId)));
  // C07-003 : un accès limité ne rattache un restaurant qu'à une société de son périmètre.
  if (!company || (ctx.establishmentIds !== null && !(await scopedCompanyIds(ctx, dbx)).includes(company.id)))
    throw new NotFoundError("Société introuvable dans cette organisation");
  return dbx.transaction(async (tx) => {
    const [e] = await tx
      .insert(schema.establishments)
      .values({ ...data, organizationId: ctx.organizationId })
      .returning();
    // Un compte limité à certains établissements voit aussitôt celui qu'il vient de créer.
    if (ctx.establishmentIds !== null) {
      const [m] = await tx
        .select({ id: schema.memberships.id })
        .from(schema.memberships)
        .where(
          and(eq(schema.memberships.userId, ctx.userId), eq(schema.memberships.organizationId, ctx.organizationId)),
        );
      if (m)
        await tx
          .insert(schema.membershipEstablishments)
          .values({ membershipId: m.id, establishmentId: e!.id })
          .onConflictDoNothing();
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "establishment.create",
      entityType: "establishment",
      entityId: e!.id,
      after: e,
    });
    return e!;
  });
}

/**
 * Autre restaurant du compte qui porte déjà ce SIRET (C07-005). Simple avertissement : un bar et un restaurant à la même
 * adresse peuvent partager un SIRET, l'enregistrement n'est donc jamais refusé.
 */
export async function sameSiretName(
  ctx: AccessContext,
  e: { id: string; siret: string | null },
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (!e.siret) return null;
  const twin = (await listEstablishments(ctx, dbx)).find((r) => r.e.id !== e.id && r.e.siret === e.siret);
  return twin?.e.name ?? null;
}

/**
 * Société du restaurant dont le SIREN n'est pas celui du SIRET saisi (C07-109) : contrats et DPAE citeraient deux entreprises.
 * Simple avertissement, comme pour un SIRET partagé.
 */
export async function siretOtherCompany(
  ctx: AccessContext,
  e: { companyId: string; siret: string | null },
  dbx: DB = defaultDb,
): Promise<{ legalName: string; siren: string } | null> {
  assertPermission(ctx, "structure.manage");
  if (!e.siret) return null;
  const C = schema.companies;
  const [c] = await dbx
    .select({ legalName: C.legalName, siren: C.siren })
    .from(C)
    .where(and(eq(C.id, e.companyId), eq(C.organizationId, ctx.organizationId)));
  return c?.siren && siretHorsSiren(e.siret, c.siren) ? { legalName: c.legalName, siren: c.siren } : null;
}

/** Restaurants de la société dont le SIRET n'est pas de son SIREN (C07-297) : après un changement de SIREN, à corriger. */
export async function restaurantsHorsSiren(
  ctx: AccessContext,
  c: { id: string; siren: string | null },
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "structure.manage");
  const { siren } = c;
  if (!siren) return [];
  return (await listEstablishments(ctx, dbx))
    .filter(({ e }) => e.companyId === c.id && e.siret && siretHorsSiren(e.siret, siren))
    .map(({ e }) => e.name);
}

export const establishmentUpdateSchema = establishmentSchema.omit({ companyId: true });

/** Fiche de l'établissement : nom, type, adresse, SIRET (clé de Luhn), APE (NN.NNL) et convention collective. */
export async function updateEstablishment(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof establishmentUpdateSchema>,
  dbx: DB = defaultDb,
  /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps (C07-017). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "structure.manage");
  const { id } = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.establishments)
      .where(and(eq(schema.establishments.id, id), eq(schema.establishments.organizationId, ctx.organizationId)))
      .for("no key update");
    if (!before) throw new NotFoundError("Établissement introuvable.");
    const data = establishmentUpdateSchema.parse(fusionner(input, before, untouched));
    assertUsablePostalCode(data.postalCode, before.postalCode);
    const [e] = await tx
      .update(schema.establishments)
      .set(data)
      .where(and(eq(schema.establishments.id, before.id), eq(schema.establishments.organizationId, ctx.organizationId)))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "establishment.update",
      entityType: "establishment",
      entityId: before.id,
      before: {
        name: before.name,
        kind: before.kind,
        addressLine: before.addressLine,
        postalCode: before.postalCode,
        city: before.city,
        siret: before.siret,
        apeCode: before.apeCode,
        idcc: before.idcc,
        contactEmail: before.contactEmail,
        contactPhone: before.contactPhone,
      },
      // Le numéro tel que la base le garde : retapé avec des espaces, il passait pour changé.
      after: { ...data, contactPhone: e!.contactPhone, ...moveMark(before, data) },
    });
    return e!;
  });
}

export const holdingSchema = z
  .object({
    parentCompanyId: z.string().uuid(),
    childCompanyId: z.string().uuid(),
    ownershipPct: z
      .string()
      .transform((v) => typedNumber(v, "%"))
      .refine(
        (v) => /^\d{1,3}(\.\d{1,4})?$/.test(v) && Number(v) > 0 && Number(v) <= 100,
        "Pourcentage entre 0 et 100",
      ),
  })
  .refine((v) => v.parentCompanyId !== v.childCompanyId, "Une société ne peut pas se détenir elle-même");

type HoldingLink = { parentCompanyId: string; childCompanyId: string; ownershipPct: string };

/**
 * Participation impossible (C07-005) : plus de 100 % d'une même société, ou une société qui contrôlerait (plus de 50 %) celle
 * qui la contrôle déjà, même par l'intermédiaire d'une autre. Null = possible. Règle pure.
 */
export function holdingProblem(existing: readonly HoldingLink[], added: HoldingLink): string | null {
  const already = existing
    .filter((h) => h.childCompanyId === added.childCompanyId && h.parentCompanyId !== added.parentCompanyId)
    .reduce((sum, h) => sum.plus(toDecimal(h.ownershipPct)), toDecimal("0"));
  if (already.plus(toDecimal(added.ownershipPct)).gt(100))
    return `Total supérieur à 100 % : ${already.toString().replace(".", ",")} % de cette société sont déjà détenus.`;
  const controls = (h: HoldingLink) => toDecimal(h.ownershipPct).gt(50);
  if (!controls(added)) return null;
  const reached = new Set([added.childCompanyId]);
  for (const id of reached)
    for (const h of existing) if (h.parentCompanyId === id && controls(h)) reached.add(h.childCompanyId);
  return reached.has(added.parentCompanyId)
    ? "Boucle impossible : la société détenue contrôle déjà la société détentrice."
    : null;
}

export async function createHolding(ctx: AccessContext, input: z.input<typeof holdingSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  assertWholeGroup(ctx);
  const data = holdingSchema.parse(input);
  const owned = await dbx
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .where(
      and(
        eq(schema.companies.organizationId, ctx.organizationId),
        inArray(schema.companies.id, [data.parentCompanyId, data.childCompanyId]),
      ),
    );
  if (owned.length !== 2) throw new NotFoundError("Sociétés introuvables dans cette organisation");
  return dbx.transaction(async (tx) => {
    // Total et boucle se lisent sur tout le groupe : les participations s'enregistrent l'une après l'autre (C07-016).
    // Toutes les sociétés, dans le même ordre : deux participations croisées ne se bloquent pas entre elles.
    await tx.execute(
      sql`SELECT id FROM companies WHERE organization_id = ${ctx.organizationId} ORDER BY id FOR NO KEY UPDATE`,
    );
    const all = await tx
      .select()
      .from(schema.companyHoldings)
      .where(eq(schema.companyHoldings.organizationId, ctx.organizationId));
    const problem = holdingProblem(all, data);
    if (problem) throw new StructureError(problem);
    const [h] = await tx
      .insert(schema.companyHoldings)
      .values({ ...data, organizationId: ctx.organizationId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "holding.create",
      entityType: "company_holding",
      entityId: h!.id,
      after: h,
    });
    return h!;
  });
}

/**
 * Retire une participation (lien holding → filiale). Aucune donnée métier n'en dépend : simple confirmation.
 * Droit : structure.manage avec accès à tous les établissements (propriétaire, administrateur), ou super-administrateur
 * de la plateforme ; toujours dans l'organisation courante.
 */
export async function deleteHolding(ctx: AccessContext, holdingId: string, dbx: DB = defaultDb) {
  if (!(await canDeleteHolding(ctx, dbx))) {
    assertPermission(ctx, "structure.manage");
    throw new PermissionDeniedError("structure.manage");
  }
  if (!z.string().uuid().safeParse(holdingId).success)
    throw new NotFoundError("Participation introuvable dans cette organisation");
  return dbx.transaction(async (tx) => {
    const H = schema.companyHoldings;
    const [h] = await tx
      .delete(H)
      .where(and(eq(H.id, holdingId), eq(H.organizationId, ctx.organizationId)))
      .returning();
    if (!h) throw new NotFoundError("Participation introuvable dans cette organisation");
    const names = await tx
      .select({ id: schema.companies.id, n: schema.companies.legalName })
      .from(schema.companies)
      .where(
        and(
          eq(schema.companies.organizationId, ctx.organizationId),
          inArray(schema.companies.id, [h.parentCompanyId, h.childCompanyId]),
        ),
      );
    const name = new Map(names.map((c) => [c.id, c.n]));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "holding.delete",
      entityType: "company_holding",
      entityId: h.id,
      before: { ...h, parentName: name.get(h.parentCompanyId) ?? null, childName: name.get(h.childCompanyId) ?? null },
    });
    return h;
  });
}
