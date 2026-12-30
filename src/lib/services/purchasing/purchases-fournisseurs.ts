import { ordreNom } from "@/lib/db/contient";
import { fusionner } from "@/lib/web/saisie-fusion";
import { allFor } from "@/lib/db/concurrency";
import { estAdresseMail } from "@/lib/format/adresse-mail";
export { orderMailboxes } from "@/lib/purchasing/order-mailboxes";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { FRANCO_UNITS } from "@/lib/purchasing/franco";
import { and, eq, isNull, asc, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { EXPENSE_CATEGORY_CODES, D, assertFeeTiers, toDecimal } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { followSupplierAddress } from "@/lib/services/core/mail-adresse-corrigee";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { toggleDeliveryDay, DeliveryDaysError } from "@/lib/purchasing/order-day";
import { supplierFamilyOptions, resolveSupplierFamily } from "@/lib/purchasing/supplier-families";
import { feeRule } from "@/lib/services/purchasing/orders-commun";
import { refreshDraftFeesUnchecked } from "@/lib/services/purchasing/orders";
import { codePostalSerre } from "@/lib/contact";
import { optText, uniqueViolation, PurchaseError } from "@/lib/services/purchasing/purchases-commun";

export const supplierSchema = z
  .object({
    name: z.string().trim().min(2, "Nom du fournisseur obligatoire").max(120),
    siret: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v.replace(/\s/g, "") : null))
      .refine((v) => v === null || /^\d{14}$/.test(v), "Le SIRET compte 14 chiffres"),
    vatNumber: optText(20),
    contactName: optText(120),
    email: z
      .string()
      .trim()
      .optional()
      .transform((v) => v || null)
      .refine((v) => v === null || estAdresseMail(v), "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr)."),
    /** Une à cinq adresses séparées par une virgule (v0.216) : chacune reçoit le bon. */
    orderEmail: z
      .string()
      .trim()
      .optional()
      .transform((v) =>
        v
          ? [
              ...new Set(
                v
                  .split(/[\s,;]+/)
                  .map((x) => x.toLowerCase())
                  .filter(Boolean),
              ),
            ].join(", ")
          : null,
      )
      .refine(
        (v) => v === null || (v.split(", ").length <= 5 && v.split(", ").every((x) => estAdresseMail(x))),
        "E-mails des commandes invalides (5 au plus, séparés par une virgule)",
      ),
    customerRef: optText(60),
    family: optText(60),
    orderNote: optText(300),
    phone: optText(30),
    addressLine: optText(200),
    postalCode: optText(10).transform(codePostalSerre),
    city: optText(80),
    paymentTermsDays: z
      .union([z.string(), z.number()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? null : Number(v)))
      .refine(
        (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 365),
        "Délai de paiement : nombre de jours entre 0 et 365",
      ),
    defaultCategory: z.enum(EXPENSE_CATEGORY_CODES).default("food"),
    notes: optText(2000),
    minOrderHt: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Minimum de commande invalide (ex. 200)"),
    /** Unité du franco (v0.429) : « eur » (défaut), « bouteille » ou « L ». */
    minOrderUnit: z.enum(FRANCO_UNITS).optional().nullable(),
    orderCutoff: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Heure limite au format HH:MM"),
    leadTimeDays: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
      .refine(
        (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 60),
        "Délai de livraison : jours entre 0 et 60",
      ),
    /** Jours de livraison ISO (v0.171) : 1 = lundi … 7 = dimanche ; vide = tous les jours. */
    deliveryDays: z
      .array(z.union([z.string(), z.number()]))
      .optional()
      .nullable()
      .transform((v) => [...new Set((v ?? []).map(Number))].sort((a, b) => a - b))
      .refine((v) => v.every((d) => Number.isInteger(d) && d >= 1 && d <= 7), "Jours de livraison invalides"),
    deliveryFeeMode: z.enum(["none", "fixed", "tiers", "percent"]).default("none"),
    deliveryFeeFixed: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Frais de livraison invalides"),
    /** Pourcentage saisi en % (ex. 3,5) et stocké en fraction (0.035). */
    deliveryFeePercent: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v, "%") : null))
      .refine(
        (v) => v === null || (/^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100),
        "Pourcentage invalide (ex. 3,5)",
      )
      .transform((v) => (v === null ? null : new D(v).div(100).toFixed(4))),
    deliveryFeeTiers: z
      .array(z.object({ from: z.string(), fee: z.string() }))
      .optional()
      .nullable()
      .transform((ts) =>
        (ts ?? [])
          .map((t) => ({
            from: typedNumber(t.from),
            fee: typedNumber(t.fee),
          }))
          .filter((t) => t.from !== "" || t.fee !== ""),
      )
      .refine(
        (ts) => ts.every((t) => /^\d{1,9}(\.\d{1,2})?$/.test(t.from) && /^\d{1,9}(\.\d{1,2})?$/.test(t.fee)),
        "Paliers : montants invalides",
      )
      .refine((ts) => {
        try {
          assertFeeTiers(ts);
          return true;
        } catch {
          return false;
        }
      }, "Paliers : chaque seuil doit être supérieur au précédent"),
  })
  .refine((v) => v.deliveryFeeMode !== "fixed" || v.deliveryFeeFixed !== null, {
    message: "Indiquez le montant fixe des frais de livraison",
    path: ["deliveryFeeFixed"],
  })
  .refine((v) => v.deliveryFeeMode !== "percent" || v.deliveryFeePercent !== null, {
    message: "Indiquez le pourcentage des frais de livraison",
    path: ["deliveryFeePercent"],
  })
  .refine((v) => v.deliveryFeeMode !== "tiers" || v.deliveryFeeTiers.length > 0, {
    message: "Ajoutez au moins un palier de frais",
    path: ["deliveryFeeTiers"],
  })
  // Franco en bouteilles ou en litres (v0.429) : le minimum saisi passe dans min_order_quantity, jamais avec un franco en euros.
  .transform(({ minOrderUnit, ...v }) =>
    (minOrderUnit === "bouteille" || minOrderUnit === "L") && v.minOrderHt
      ? { ...v, minOrderHt: null, minOrderQuantity: v.minOrderHt, minOrderUnit: minOrderUnit as string | null }
      : { ...v, minOrderQuantity: null as string | null, minOrderUnit: null as string | null },
  );

/* ───────────── Fournisseurs ───────────── */

/** `includeDeleted` : aussi les fournisseurs supprimés gardés pour nommer l'historique (v0.354), pour les filtres d'historique. */
export async function listSuppliers(
  ctx: AccessContext,
  opts: { includeArchived?: boolean; includeDeleted?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  return dbx
    .select()
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.organizationId, ctx.organizationId),
        opts.includeArchived ? undefined : isNull(schema.suppliers.archivedAt),
        opts.includeArchived && opts.includeDeleted ? undefined : isNull(schema.suppliers.deletedAt),
      ),
    )
    .orderBy(asc(ordreNom(schema.suppliers.name)));
}

export async function getSupplier(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!z.string().uuid().safeParse(id).success) return null;
  const [s] = await dbx
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)));
  return s ?? null;
}

/**
 * Familles proposées sur la fiche fournisseur et pour « Changer de famille » (v0.362) : familles prédéfinies, plus celles
 * déjà utilisées par les fournisseurs et les produits de ce compte (filtrage organization_id), sans doublon.
 */
export async function listSupplierFamilies(ctx: AccessContext, dbx: DB = defaultDb): Promise<string[]> {
  assertPermission(ctx, "purchases.view");
  const S = schema.suppliers,
    P = schema.purchaseItems;
  const [sup, prod] = await allFor(dbx, [
    () =>
      dbx
        .selectDistinct({ f: S.family })
        .from(S)
        .where(and(eq(S.organizationId, ctx.organizationId), isNull(S.deletedAt))),
    () =>
      dbx
        .selectDistinct({ f: P.family })
        .from(P)
        .where(and(eq(P.organizationId, ctx.organizationId), isNull(P.archivedAt))),
  ]);
  return supplierFamilyOptions([...sup, ...prod].map((r) => r.f));
}

/** Famille saisie ramenée à une famille de la liste si elle lui ressemble (ni faute ni doublon), sinon nouvelle famille. */
async function cleanFamily<T extends { family: string | null }>(ctx: AccessContext, data: T, dbx: DB): Promise<T> {
  if (!data.family) return data;
  return { ...data, family: resolveSupplierFamily(data.family, await listSupplierFamilies(ctx, dbx)) };
}

export async function createSupplier(ctx: AccessContext, input: z.input<typeof supplierSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const data = await cleanFamily(ctx, supplierSchema.parse(input), dbx);
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.suppliers)
        .values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId })
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "supplier.create",
        entityType: "supplier",
        entityId: row!.id,
        after: row,
      });
      return row!;
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PurchaseError("Un fournisseur porte déjà ce nom.");
    throw e;
  }
}

/** Nom comparable : sans accents, majuscules ni ponctuation ; les lettres de toutes les langues restent (« Sushi 寿司 »). */
const supplierNameKey = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Fournisseur déjà enregistré sous le même nom, aux accents, majuscules et ponctuation près (« BOUCHERIE MARTIN » et
 * « Boucherie Martin ») : la base ne refuse que le nom identique, et deux fiches séparent les prix et les commandes.
 */
export async function sameNameSupplier(ctx: AccessContext, name: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const wanted = supplierNameKey(name);
  if (!wanted) return null;
  const rows = await dbx
    .select({ id: schema.suppliers.id, name: schema.suppliers.name, archivedAt: schema.suppliers.archivedAt })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.deletedAt)));
  const same = rows.filter((r) => supplierNameKey(r.name) === wanted);
  return same.find((r) => !r.archivedAt) ?? same[0] ?? null;
}

/** Fournisseur ajouté depuis la réception HACCP (v0.350) : la fiche existante du même nom (casse ignorée) est reprise, sinon créée. */
export async function findOrCreateSupplierByName(ctx: AccessContext, name: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const clean = name.trim().replace(/\s+/g, " ");
  const [found] = await dbx
    .select()
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.organizationId, ctx.organizationId),
        sql`lower(${schema.suppliers.name}) = lower(${clean})`,
      ),
    );
  if (found) return found;
  // Même nom aux accents ou à la ponctuation près (« Maree Durand ») : la fiche déjà ouverte est reprise, jamais une seconde.
  const same = await sameNameSupplier(ctx, clean, dbx);
  const known = same && !same.archivedAt ? await getSupplier(ctx, same.id, dbx) : null;
  return known ?? createSupplier(ctx, { name: clean }, dbx);
}

export async function updateSupplier(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof supplierSchema>,
  dbx: DB = defaultDb,
  /** Cases non touchées : elles gardent ce qu'un collègue y a mis depuis un autre écran, comme le planning (C12-078). */
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "purchases.manage");
  if (!z.uuid().safeParse(id).success) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
  try {
    return await dbx.transaction(async (tx) => {
      // Relue en la tenant (C12-100) : deux enregistrements au même instant remettaient les cases de l'autre.
      const [before] = await tx
        .select()
        .from(schema.suppliers)
        .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)))
        .for("no key update");
      if (!before) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
      if (before.deletedAt) throw new PurchaseError("Fournisseur supprimé : sa fiche ne peut plus être modifiée.");
      // Le franco est un montant et son unité : touché d'un côté, les deux viennent de la saisie.
      const franco = inchanges.has("minOrderHt") && inchanges.has("minOrderUnit");
      const garde = new Set([...inchanges].filter((k) => franco || !["minOrderHt", "minOrderUnit"].includes(k)));
      const minimum = before.minOrderUnit ? before.minOrderQuantity : before.minOrderHt;
      const enregistre = {
        ...before,
        // La base rend « 200.0000 », refusé à la saisie.
        minOrderHt: minimum === null ? null : toDecimal(minimum).toString(),
        minOrderUnit: before.minOrderUnit ?? "eur",
      };
      const merged = fusionner(input, enregistre as Partial<typeof input>, garde);
      const data = await cleanFamily(ctx, supplierSchema.parse(merged), tx as unknown as DB);
      const [row] = await tx
        .update(schema.suppliers)
        .set(data)
        .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "supplier.update",
        entityType: "supplier",
        entityId: id,
        before,
        after: row,
      });
      await followSupplierAddress(tx, ctx.organizationId, id, before, row!);
      const fees = (x: typeof before) => JSON.stringify(feeRule(x));
      if (fees(row!) !== fees(before)) await refreshDraftFeesUnchecked(tx, ctx.organizationId, id);
      return row!;
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PurchaseError("Un fournisseur porte déjà ce nom.");
    throw e;
  }
}

/**
 * « Changer de famille » sur les fournisseurs cochés (v0.362) : une famille de la liste, une nouvelle famille, ou aucune
 * (null). Seuls les fournisseurs du compte, non supprimés, sont changés ; une ligne de journal par fournisseur.
 */
export async function setSuppliersFamily(
  ctx: AccessContext,
  ids: string[],
  family: string | null,
  dbx: DB = defaultDb,
): Promise<{ updated: number; family: string | null }> {
  assertPermission(ctx, "purchases.manage");
  const list = [...new Set(ids)];
  if (!list.length) throw new PurchaseError("Cochez au moins un fournisseur.");
  if (list.length > 500 || list.some((id) => !/^[0-9a-f-]{36}$/i.test(id)))
    throw new PurchaseError("Fournisseurs introuvables.", { code: "introuvable" });
  const raw = (family ?? "").replace(/\s+/g, " ").trim();
  if (raw.length > 60) throw new PurchaseError("Famille trop longue : 60 caractères au plus.");
  const fam = raw ? resolveSupplierFamily(raw, await listSupplierFamilies(ctx, dbx)) : null;
  const S = schema.suppliers;
  return dbx.transaction(async (tx) => {
    const before = await tx
      .select({ id: S.id, family: S.family })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.id, list), isNull(S.deletedAt)))
      .for("update");
    if (before.length !== list.length)
      throw new PurchaseError("Un fournisseur coché n'existe plus : rechargez la page.");
    await tx
      .update(S)
      .set({ family: fam })
      .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.id, list), isNull(S.deletedAt)));
    for (const b of before) {
      if ((b.family ?? null) === fam) continue;
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "supplier.family",
        entityType: "supplier",
        entityId: b.id,
        before: { family: b.family },
        after: { family: fam },
      });
    }
    return { updated: before.length, family: fam };
  });
}

export async function setSupplierArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await requireAllEstablishments(ctx, dbx);
  const before = await getSupplier(ctx, id, dbx);
  if (!before) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
  const supprime = "Fournisseur supprimé : il ne reste que pour l'historique et ne peut pas être restauré.";
  if (before.deletedAt) throw new PurchaseError(supprime);
  await dbx.transaction(async (tx) => {
    // Supprimé par un collègue entre-temps : il ne revient pas dans les listes (C12-384).
    const [row] = await tx
      .update(schema.suppliers)
      .set({ archivedAt: archived ? new Date() : null })
      .where(
        and(
          eq(schema.suppliers.id, id),
          eq(schema.suppliers.organizationId, ctx.organizationId),
          isNull(schema.suppliers.deletedAt),
        ),
      )
      .returning({ id: schema.suppliers.id });
    if (!row) throw new PurchaseError(supprime);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "supplier.archive" : "supplier.restore",
      entityType: "supplier",
      entityId: id,
    });
  });
}

/**
 * Planning fournisseurs à cocher (v0.351) : coche ou décoche un jour de livraison, enregistré tout de suite. Le jour est
 * recalculé depuis la ligne verrouillée (deux clics rapides ne s'écrasent pas). Sert ensuite partout : dates livrables de
 * Commander, fiche fournisseur, « qui commander aujourd'hui », commandes récurrentes.
 */
export async function setSupplierDeliveryDay(
  ctx: AccessContext,
  id: string,
  day: number,
  on: boolean,
  dbx: DB = defaultDb,
): Promise<number[]> {
  assertPermission(ctx, "purchases.manage");
  return dbx.transaction(async (tx) => {
    const [cur] = await tx
      .select({ deliveryDays: schema.suppliers.deliveryDays, archivedAt: schema.suppliers.archivedAt })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)))
      .for("update");
    if (!cur) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
    if (cur.archivedAt) throw new PurchaseError("Fournisseur archivé : restaurez-le pour changer son planning.");
    let next: number[];
    try {
      next = toggleDeliveryDay(cur.deliveryDays, day, on);
    } catch (e) {
      if (e instanceof DeliveryDaysError) throw new PurchaseError(e.message);
      throw e;
    }
    if (next.join() === [...cur.deliveryDays].sort((a, b) => a - b).join()) return next;
    await tx
      .update(schema.suppliers)
      .set({ deliveryDays: next })
      .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier.delivery_days",
      entityType: "supplier",
      entityId: id,
      before: { deliveryDays: cur.deliveryDays },
      after: { deliveryDays: next },
    });
    return next;
  });
}

/** Conditions modifiables directement dans le planning (v0.369) : franco, délai J+n, heure limite. Champ absent = inchangé. */
const planningTermsSchema = z.object({
  minOrderHt: z
    .string()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Franco invalide (ex. 200 ou 150,50)")
    .optional(),
  leadTimeDays: z
    .union([z.string(), z.number()])
    .nullable()
    .transform((v) => (v === null || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 60), "Délai : jours entre 0 et 60")
    .optional(),
  orderCutoff: z
    .string()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Heure limite au format HH:MM")
    .optional(),
  /** Unité du franco (v0.429) : envoyée avec minOrderHt ; « bouteille » ou « L » range le minimum en quantité. */
  minOrderUnit: z.enum(FRANCO_UNITS).nullable().optional(),
  /** Cas particulier écrit directement dans le planning (v0.429). */
  orderNote: z
    .string()
    .nullable()
    .transform((v) => (v ?? "").replace(/\s+/g, " ").trim() || null)
    .refine((v) => v === null || v.length <= 300, "Cas particulier : 300 caractères au maximum")
    .optional(),
});

/**
 * Planning fournisseurs (v0.369) : franco, délai (J+1…) ou heure limite modifiés dans le tableau, enregistrés tout de suite
 * sur la fiche du fournisseur (mêmes colonnes que la fiche, Commander et « qui commander aujourd'hui »).
 * v0.429 : le « Cas particulier » s'écrit aussi directement dans le tableau (même champ que la fiche).
 */
export async function setSupplierPlanningTerms(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof planningTermsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const parsed = planningTermsSchema.safeParse(input);
  if (!parsed.success) throw new PurchaseError(parsed.error.issues[0]?.message ?? "Valeur invalide.");
  const { minOrderUnit, ...rest } = parsed.data;
  const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Partial<{
    minOrderHt: string | null;
    minOrderQuantity: string | null;
    minOrderUnit: string | null;
    leadTimeDays: number | null;
    orderCutoff: string | null;
    orderNote: string | null;
  }>;
  // Franco (v0.429) : le montant saisi va en euros, ou en bouteilles / litres selon l'unité choisie (jamais les deux).
  if (patch.minOrderHt !== undefined || minOrderUnit !== undefined) {
    const v = patch.minOrderHt ?? null;
    if ((minOrderUnit === "bouteille" || minOrderUnit === "L") && v)
      Object.assign(patch, { minOrderHt: null, minOrderQuantity: v, minOrderUnit });
    else if (minOrderUnit === undefined) Object.assign(patch, { minOrderQuantity: null, minOrderUnit: null });
    else Object.assign(patch, { minOrderHt: v, minOrderQuantity: null, minOrderUnit: null });
  }
  if (!Object.keys(patch).length) throw new PurchaseError("Rien à enregistrer.");
  return dbx.transaction(async (tx) => {
    const [cur] = await tx
      .select({
        minOrderHt: schema.suppliers.minOrderHt,
        minOrderQuantity: schema.suppliers.minOrderQuantity,
        minOrderUnit: schema.suppliers.minOrderUnit,
        leadTimeDays: schema.suppliers.leadTimeDays,
        orderCutoff: schema.suppliers.orderCutoff,
        orderNote: schema.suppliers.orderNote,
        archivedAt: schema.suppliers.archivedAt,
      })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)))
      .for("update");
    if (!cur) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
    if (cur.archivedAt) throw new PurchaseError("Fournisseur archivé : restaurez-le pour changer son planning.");
    const [row] = await tx
      .update(schema.suppliers)
      .set(patch)
      .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)))
      .returning({
        minOrderHt: schema.suppliers.minOrderHt,
        minOrderQuantity: schema.suppliers.minOrderQuantity,
        minOrderUnit: schema.suppliers.minOrderUnit,
        leadTimeDays: schema.suppliers.leadTimeDays,
        orderCutoff: schema.suppliers.orderCutoff,
        orderNote: schema.suppliers.orderNote,
      });
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, cur[k as keyof typeof patch]]));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier.planning_terms",
      entityType: "supplier",
      entityId: id,
      before,
      after: patch,
    });
    return row!;
  });
}
