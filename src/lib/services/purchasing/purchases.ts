/**
 * ALTAIR Achats : fournisseurs, articles achetés, factures et avoirs d'achat, historique des prix.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 * Les factures ne sont jamais modifiées : on annule (motif obligatoire, tracé) puis on ressaisit.
 */
import { fusionner } from "@/lib/web/saisie-fusion";
import { allFor } from "@/lib/db/concurrency";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { typedNumber } from "@/lib/format/nombre-saisi";
import type { PURCHASE_UNIT_CODES } from "@/lib/db/value-lists";
type PurchaseUnit = (typeof PURCHASE_UNIT_CODES)[number];
import { FRANCO_UNITS } from "@/lib/purchasing/franco";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  COGS_CATEGORIES,
  D,
  EXPENSE_CATEGORY_CODES,
  Money,
  assertFeeTiers,
  computePurchaseTotals,
  dueDateFrom,
  parseVatRate,
  priceChangePct,
  type Period,
  toDecimal,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { DeliveryDaysError, toggleDeliveryDay } from "@/lib/purchasing/order-day";
import { resolveSupplierFamily, supplierFamilyOptions } from "@/lib/purchasing/supplier-families";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { refreshCreditSettlementUnchecked } from "@/lib/services/finance/credit-receipts";
import { motifSaisi } from "@/lib/format/motif";

export class PurchaseError extends DomainError {}

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const decimal = (label: string, places: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${places}})?$`).test(v), `${label} invalide (ex. 12,50)`);

export const PURCHASE_UNITS = [
  "kg",
  "g",
  "L",
  "cl",
  "pièce",
  "botte",
  "carton",
  "caisse",
  "pack",
  "colis",
  "bouteille",
  "fût",
  "BIB",
  "sachet",
  "lot",
  "heure",
  "forfait",
] as const;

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
    postalCode: optText(10),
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

function uniqueViolation(e: unknown): boolean {
  const s = e instanceof Error ? e.message + String((e as { cause?: unknown }).cause ?? "") : String(e);
  return /duplicate key|unique constraint/i.test(s);
}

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
    .orderBy(asc(sql`lower(${schema.suppliers.name})`));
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

/** Adresse qui reçoit les bons de commande : la boîte « commandes » du fournisseur, à défaut l'e-mail de sa fiche. */
export function orderMailboxes(s: { orderEmail?: string | null; email?: string | null }): string[] {
  const list = (s.orderEmail ?? "")
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => estAdresseMail(x));
  if (list.length) return [...new Set(list)].slice(0, 5);
  const e = s.email?.trim().toLowerCase();
  return e ? [e] : [];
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

/**
 * Produit archivé qui porte ce nom avec cette unité : réactivé et rendu, sinon null (C12-024). Le nom d'un produit archivé
 * reste réservé : un import qui voulait le recréer échouait en entier, ou perdait son prix sans le dire. Droits vérifiés
 * par l'appelant.
 */
export async function restoreArchivedItemUnchecked(
  dbx: DB,
  ctx: AccessContext,
  name: string,
  unit: string,
): Promise<string | null> {
  const I = schema.purchaseItems;
  return await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(I)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(I.organizationId, ctx.organizationId),
          isNotNull(I.archivedAt),
          sql`lower(${I.name}) = lower(${name.trim()})`,
          sql`${I.unit} = ${unit}`,
        ),
      )
      .returning({ id: I.id });
    if (!row) return null;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product.restore",
      entityType: "purchase_item",
      entityId: row.id,
      after: { source: "import" },
    });
    return row.id;
  });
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
  if (before.deletedAt)
    throw new PurchaseError("Fournisseur supprimé : il ne reste que pour l'historique et ne peut pas être restauré.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.suppliers)
      .set({ archivedAt: archived ? new Date() : null })
      .where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)));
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

/* ───────────── Factures d'achat ───────────── */

const lineSchema = z.object({
  label: z.string().trim().min(1, "Désignation obligatoire").max(160),
  category: z.enum(EXPENSE_CATEGORY_CODES),
  quantity: decimal("Quantité", 4),
  unit: z.enum(PURCHASE_UNITS),
  unitPriceHt: decimal("Prix unitaire HT", 6),
  vatRate: z.string().trim().min(1, "Taux de TVA obligatoire"),
  /** Suivre le prix de cet article dans l'historique (article créé s'il n'existe pas). */
  trackPrice: z.boolean().default(true),
});

export const invoiceSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    supplierId: z.string().uuid("Fournisseur obligatoire"),
    kind: z.enum(["invoice", "credit_note"]).default("invoice"),
    invoiceNumber: z.string().trim().min(1, "Numéro de facture obligatoire").max(60),
    invoiceDate: isoDate,
    dueDate: z
      .string()
      .optional()
      .transform((v) => v || null)
      .refine((v) => v === null || isCalendarDay(v), "Échéance incomplète : choisissez le jour, le mois et l'année."),
    printedTtc: z
      .string()
      .optional()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,13}(\.\d{1,2})?$/.test(v), "TTC imprimé invalide (ex. 1 250,40)"),
    notes: optText(2000),
    /** Bon de commande reçu dont la facture est issue (facultatif). */
    purchaseOrderId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || z.string().uuid().safeParse(v).success, "Commande invalide"),
    /** Demande d'avoir soldée par cet avoir (facultatif). */
    creditRequestId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || z.string().uuid().safeParse(v).success, "Demande d'avoir invalide"),
    lines: z.array(lineSchema).min(1, "Ajoutez au moins une ligne").max(200, "200 lignes au maximum"),
  })
  .refine((v) => v.dueDate === null || v.dueDate >= v.invoiceDate, {
    message: "L'échéance ne peut pas précéder la date de facture",
    path: ["dueDate"],
  });

export type InvoiceInput = z.input<typeof invoiceSchema>;

async function findOrCreateItem(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  name: string,
  unit: PurchaseUnit,
  category: string,
) {
  const same = and(
    eq(schema.purchaseItems.organizationId, ctx.organizationId),
    sql`lower(${schema.purchaseItems.name}) = lower(${name})`,
    eq(schema.purchaseItems.unit, unit),
  );
  const [found] = await tx.select({ id: schema.purchaseItems.id }).from(schema.purchaseItems).where(same);
  if (found) return found.id;
  const [created] = await tx
    .insert(schema.purchaseItems)
    .values({ organizationId: ctx.organizationId, name, unit, category })
    // Même produit créé au même instant par une autre facture : on reprend le sien au lieu d'échouer.
    .onConflictDoNothing()
    .returning({ id: schema.purchaseItems.id });
  if (created) return created.id;
  const [twin] = await tx.select({ id: schema.purchaseItems.id }).from(schema.purchaseItems).where(same);
  if (!twin) throw new PurchaseError(`Le produit « ${name} » n'a pas pu être créé : réessayez.`);
  return twin.id;
}

export async function createInvoice(ctx: AccessContext, input: InvoiceInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const data = invoiceSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  // Une facture peut être postdatée de quelques jours ; au-delà, c'est une faute de frappe, et son prix resterait « le dernier ».
  const latest = new Date(Date.now() + 31 * 86_400_000).toISOString().slice(0, 10);
  if (data.invoiceDate > latest || data.invoiceDate < "2000-01-01")
    throw new PurchaseError(
      `Vérifiez la date de la facture : ${data.invoiceDate.split("-").reverse().join("/")} est trop loin d'aujourd'hui.`,
    );
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    data.establishmentId,
    data.invoiceDate,
    (m) => new PurchaseError(m),
    { cogs: data.lines.some((l) => (COGS_CATEGORIES as readonly string[]).includes(l.category)) },
  );
  const supplier = await getSupplier(ctx, data.supplierId, dbx);
  if (!supplier) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
  let purchaseOrderId = data.purchaseOrderId;
  if (data.creditRequestId) {
    const [cr] = await dbx
      .select()
      .from(schema.creditRequests)
      .where(
        and(
          eq(schema.creditRequests.id, data.creditRequestId),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
        ),
      );
    if (!cr || (cr.status !== "open" && cr.status !== "sent" && cr.status !== "partial"))
      throw new PurchaseError("La demande d'avoir est introuvable ou déjà soldée.", { code: "introuvable" });
    if (data.kind !== "credit_note") throw new PurchaseError("Seul un avoir peut solder une demande d'avoir.");
    if (cr.establishmentId !== data.establishmentId || cr.supplierId !== data.supplierId)
      throw new PurchaseError("L'avoir doit avoir le même fournisseur et le même établissement que la demande.");
    // Avoir d'une livraison réceptionnée : la réception porte les quantités, l'avoir ne modifie pas le stock (comme la facture liée).
    purchaseOrderId = cr.purchaseOrderId;
  } else if (data.purchaseOrderId) {
    const [po] = await dbx
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.id, data.purchaseOrderId),
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        ),
      );
    if (!po || po.status !== "received") throw new PurchaseError("La commande liée doit être réceptionnée.");
    if (po.establishmentId !== data.establishmentId || po.supplierId !== data.supplierId)
      throw new PurchaseError("La facture doit avoir le même fournisseur et le même établissement que la commande.");
    if (data.kind !== "invoice") throw new PurchaseError("Seule une facture peut être liée à une commande.");
  }
  const rates = data.lines.map((l) => parseVatRate(l.vatRate));
  const totals = computePurchaseTotals(
    data.lines.map((l, i) => ({ quantity: l.quantity, unitPriceHt: l.unitPriceHt, vatRate: rates[i]!.toString() })),
  );
  const dueDate = data.dueDate ?? dueDateFrom(data.invoiceDate, supplier.paymentTermsDays);
  try {
    return await dbx.transaction(async (tx) => {
      const [inv] = await tx
        .insert(schema.purchaseInvoices)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          supplierId: data.supplierId,
          kind: data.kind,
          invoiceNumber: data.invoiceNumber,
          invoiceDate: data.invoiceDate,
          dueDate,
          totalHt: totals.ht.toFixed(),
          totalVat: totals.vat.toFixed(),
          totalTtc: totals.ttc.toFixed(),
          printedTtc: data.printedTtc,
          notes: data.notes,
          createdBy: ctx.userId,
          purchaseOrderId,
          creditRequestId: data.creditRequestId,
        })
        .returning();
      if (data.creditRequestId) {
        // Audit Achats du 20/12/2026 (AV-01) : l'avoir s'ajoute aux avoirs reçus de la demande ; elle n'est soldée que s'ils
        // couvrent tout le montant demandé, sinon elle reste « Avoir partiel reçu » avec le reste à récupérer.
        // Statut revérifié sous verrou : la demande a pu être soldée, refusée ou annulée depuis le contrôle ci-dessus.
        const locked = await tx.execute(
          sql`SELECT status FROM credit_requests WHERE id = ${data.creditRequestId} FOR UPDATE`,
        );
        const st = (locked.rows as { status: string }[])[0]?.status;
        if (st !== "open" && st !== "sent" && st !== "partial")
          throw new PurchaseError("La demande d'avoir vient d'être soldée ou annulée : rechargez la page.");
        await tx.insert(schema.creditRequestReceipts).values({
          organizationId: ctx.organizationId,
          requestId: data.creditRequestId,
          supplierId: data.supplierId,
          creditNoteNumber: data.invoiceNumber,
          creditNoteDate: data.invoiceDate,
          amountHt: totals.ht.toFixed(),
          purchaseInvoiceId: inv!.id,
          createdBy: ctx.userId,
        });
        const settled = await refreshCreditSettlementUnchecked(
          tx,
          ctx.organizationId,
          data.creditRequestId,
          ctx.userId,
        );
        if (!settled) throw new PurchaseError("La demande d'avoir vient d'être soldée ou annulée : rechargez la page.");
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "credit_request.accept",
          entityType: "credit_request",
          entityId: data.creditRequestId,
          after: {
            status: settled.status,
            creditNoteId: inv!.id,
            creditedHt: settled.receivedHt.toFixed(),
            remainingHt: settled.remainingHt.toFixed(),
          },
        });
      }
      const lines = [];
      for (const [i, l] of data.lines.entries()) {
        const itemId = l.trackPrice ? await findOrCreateItem(tx, ctx, l.label, l.unit, l.category) : null;
        lines.push({
          organizationId: ctx.organizationId,
          invoiceId: inv!.id,
          position: i + 1,
          itemId,
          label: l.label,
          category: l.category,
          quantity: totals.lines[i]!.quantity.toFixed(4),
          unit: l.unit,
          unitPriceHt: totals.lines[i]!.unitPriceHt.toFixed(6),
          vatRate: rates[i]!.toFixed(4),
          lineHt: totals.lines[i]!.lineHt.toFixed(),
        });
      }
      await tx.insert(schema.purchaseInvoiceLines).values(lines);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: data.kind === "invoice" ? "purchase_invoice.create" : "purchase_credit_note.create",
        entityType: "purchase_invoice",
        entityId: inv!.id,
        after: { ...inv, lines: lines.length },
      });
      return inv!;
    });
  } catch (e) {
    if (/credit_request_receipts_number_uq/.test(String(e) + String((e as { cause?: unknown }).cause ?? "")))
      throw new PurchaseError(`L'avoir n° ${data.invoiceNumber} est déjà noté sur cette demande.`);
    if (/purchase_invoices_order_uq/.test(String(e) + String((e as { cause?: unknown }).cause ?? "")))
      throw new PurchaseError("Cette commande a déjà une facture enregistrée.");
    if (uniqueViolation(e))
      throw new PurchaseError(
        `Ce fournisseur a déjà un${data.kind === "invoice" ? "e facture" : " avoir"} n° ${data.invoiceNumber} enregistré${data.kind === "invoice" ? "e" : ""}.`,
      );
    throw e;
  }
}

export async function cancelInvoice(ctx: AccessContext, input: { id: string; reason: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.cancel");
  const reason = motifSaisi(input.reason);
  if (reason.length < 3) throw new PurchaseError("Un motif d'annulation est obligatoire.");
  const [before] = await dbx
    .select()
    .from(schema.purchaseInvoices)
    .where(
      and(
        eq(schema.purchaseInvoices.id, input.id),
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        isNull(schema.purchaseInvoices.cancelledAt),
      ),
    );
  if (!before) throw new PurchaseError("Facture introuvable ou déjà annulée.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  const cats = await dbx
    .selectDistinct({ c: schema.purchaseInvoiceLines.category })
    .from(schema.purchaseInvoiceLines)
    .where(eq(schema.purchaseInvoiceLines.invoiceId, before.id));
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    before.establishmentId,
    before.invoiceDate,
    (m) => new PurchaseError(m),
    { cogs: cats.some((x) => (COGS_CATEGORIES as readonly string[]).includes(x.c)) },
  );
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.purchaseInvoices)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancellationReason: reason.slice(0, 300) })
      .where(and(eq(schema.purchaseInvoices.id, input.id), isNull(schema.purchaseInvoices.cancelledAt)))
      .returning({ id: schema.purchaseInvoices.id });
    if (!done) throw new PurchaseError("Facture introuvable ou déjà annulée.", { code: "introuvable" });
    if (before.creditRequestId) {
      // L'avoir annulé ne compte plus dans les avoirs reçus : la demande redevient partielle ou envoyée.
      await tx
        .update(schema.creditRequestReceipts)
        .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: reason.slice(0, 300) })
        .where(
          and(
            eq(schema.creditRequestReceipts.purchaseInvoiceId, before.id),
            isNull(schema.creditRequestReceipts.cancelledAt),
          ),
        );
      const settled = await refreshCreditSettlementUnchecked(
        tx,
        ctx.organizationId,
        before.creditRequestId,
        ctx.userId,
      );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "credit_request.reopen",
        entityType: "credit_request",
        entityId: before.creditRequestId,
        after: { status: settled?.status ?? null, reason: "avoir annulé" },
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_invoice.cancel",
      entityType: "purchase_invoice",
      entityId: input.id,
      before,
      after: { reason },
    });
  });
}

export async function listInvoices(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { supplierId?: string; includeCancelled?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      inv: schema.purchaseInvoices,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
    })
    .from(schema.purchaseInvoices)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        gte(schema.purchaseInvoices.invoiceDate, period.from),
        lte(schema.purchaseInvoices.invoiceDate, period.to),
        opts.supplierId ? eq(schema.purchaseInvoices.supplierId, opts.supplierId) : undefined,
        opts.includeCancelled ? undefined : isNull(schema.purchaseInvoices.cancelledAt),
      ),
    )
    .orderBy(desc(schema.purchaseInvoices.invoiceDate), desc(schema.purchaseInvoices.createdAt));
}

export async function getInvoice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!z.string().uuid().safeParse(id).success) return null;
  const [row] = await dbx
    .select({
      inv: schema.purchaseInvoices,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      createdByName: schema.users.displayName,
    })
    .from(schema.purchaseInvoices)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.purchaseInvoices.createdBy))
    .where(and(eq(schema.purchaseInvoices.id, id), eq(schema.purchaseInvoices.organizationId, ctx.organizationId)));
  if (!row) return null;
  await requireEstablishment(ctx, row.inv.establishmentId, dbx);
  const lines = await dbx
    .select()
    .from(schema.purchaseInvoiceLines)
    .where(
      and(
        eq(schema.purchaseInvoiceLines.invoiceId, id),
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.purchaseInvoiceLines.position));
  const printedGap = row.inv.printedTtc ? Money.of(row.inv.printedTtc).sub(Money.of(row.inv.totalTtc)) : null;
  const possibleDuplicates = row.inv.cancelledAt ? [] : await possibleDuplicateInvoicesUnchecked(ctx, row.inv, dbx);
  return {
    ...row,
    lines,
    printedGap: printedGap && !printedGap.isZero() ? printedGap.toFixed() : null,
    possibleDuplicates,
  };
}

/** Fenêtre de recherche des doublons de facture, en jours de part et d'autre de la date de la pièce. */
export const DUPLICATE_WINDOW_DAYS = 7;

/**
 * Doublons possibles d'une pièce (audit Achats du 20/12/2026, lot 2) : même fournisseur, même type, même TTC, date à
 * 7 jours près, numéro différent (le même numéro est déjà refusé). Avertissement seulement : rien n'est annulé ni bloqué.
 */
export async function possibleDuplicateInvoicesUnchecked(
  ctx: AccessContext,
  inv: Pick<
    typeof schema.purchaseInvoices.$inferSelect,
    "id" | "supplierId" | "kind" | "totalTtc" | "invoiceDate" | "establishmentId"
  >,
  dbx: DB,
) {
  const P = schema.purchaseInvoices;
  return dbx
    .select({ id: P.id, invoiceNumber: P.invoiceNumber, invoiceDate: P.invoiceDate, totalTtc: P.totalTtc })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.supplierId, inv.supplierId),
        eq(P.kind, inv.kind),
        eq(P.totalTtc, inv.totalTtc),
        ne(P.id, inv.id),
        isNull(P.cancelledAt),
        sql`${P.invoiceDate} BETWEEN ${inv.invoiceDate}::date - ${DUPLICATE_WINDOW_DAYS}::int AND ${inv.invoiceDate}::date + ${DUPLICATE_WINDOW_DAYS}::int`,
      ),
    )
    .orderBy(asc(P.invoiceDate))
    .limit(5);
}

/** Signe comptable : un avoir diminue les achats. */
export const signed = (kind: string, amount: string) =>
  kind === "credit_note" ? Money.of(amount).negate() : Money.of(amount);

/** Lignes des factures et avoirs d'achat de la période, hors annulés. */
export async function purchaseLinesOf(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      kind: schema.purchaseInvoices.kind,
      category: schema.purchaseInvoiceLines.category,
      label: schema.purchaseInvoiceLines.label,
      quantity: schema.purchaseInvoiceLines.quantity,
      unit: schema.purchaseInvoiceLines.unit,
      lineHt: schema.purchaseInvoiceLines.lineHt,
      item: schema.purchaseItems.name,
      family: schema.purchaseItems.family,
      supplier: schema.suppliers.name,
      invoiceId: schema.purchaseInvoices.id,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseInvoiceLines.itemId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        gte(schema.purchaseInvoices.invoiceDate, period.from),
        lte(schema.purchaseInvoices.invoiceDate, period.to),
        isNull(schema.purchaseInvoices.cancelledAt),
      ),
    );
}

/** Achats HT de chaque date de facture (factures − avoirs, hors annulées). */
export async function purchasesByDay(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const P = schema.purchaseInvoices,
    L = schema.purchaseInvoiceLines;
  return dbx
    .select({
      jour: P.invoiceDate,
      ht: sql<string>`sum(CASE WHEN ${P.kind} = 'credit_note' THEN -${L.lineHt} ELSE ${L.lineHt} END)::text`,
      factures: sql<number>`count(DISTINCT ${P.id})::int`,
    })
    .from(L)
    .innerJoin(P, eq(P.id, L.invoiceId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.invoiceDate, period.from),
        lte(P.invoiceDate, period.to),
        isNull(P.cancelledAt),
      ),
    )
    .groupBy(P.invoiceDate)
    .orderBy(asc(P.invoiceDate));
}

/** Achats HT de la période par catégorie et par fournisseur (factures − avoirs, hors annulées). */
export async function purchasesSummary(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const rows = await purchaseLinesOf(ctx, establishmentIds, period, dbx);
  const byCategory = new Map<string, Money>();
  const bySup = new Map<string, { ht: Money; invoices: Set<string> }>();
  let total = Money.zero();
  for (const r of rows) {
    const v = signed(r.kind, r.lineHt);
    total = total.add(v);
    byCategory.set(r.category, (byCategory.get(r.category) ?? Money.zero()).add(v));
    const s = bySup.get(r.supplier) ?? { ht: Money.zero(), invoices: new Set<string>() };
    s.ht = s.ht.add(v);
    s.invoices.add(r.invoiceId);
    bySup.set(r.supplier, s);
  }
  const bySupplier = [...bySup.entries()]
    .map(([name, s]) => ({ name, ht: s.ht, count: s.invoices.size }))
    .sort((a, b) => b.ht.compare(a.ht));
  return { totalHt: total, byCategory, bySupplier, invoiceCount: new Set(rows.map((r) => r.invoiceId)).size };
}

export async function priceHistory(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!z.string().uuid().safeParse(itemId).success) return null;
  const [item] = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) return null;
  const scope = ctx.establishmentIds;
  const rows = await dbx
    .select({
      date: schema.purchaseInvoices.invoiceDate,
      unitPriceHt: schema.purchaseInvoiceLines.unitPriceHt,
      supplier: schema.suppliers.name,
      invoiceId: schema.purchaseInvoices.id,
      invoiceNumber: schema.purchaseInvoices.invoiceNumber,
      establishment: schema.establishments.name,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .where(
      and(
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoiceLines.itemId, itemId),
        isNull(schema.purchaseInvoices.cancelledAt),
        eq(schema.purchaseInvoices.kind, "invoice"),
        scope
          ? inArray(
              schema.purchaseInvoices.establishmentId,
              scope.length ? scope : ["00000000-0000-0000-0000-000000000000"],
            )
          : undefined,
      ),
    )
    .orderBy(asc(schema.purchaseInvoices.invoiceDate), asc(schema.purchaseInvoiceLines.createdAt));
  // Livraisons reçues dont la facture n'est pas saisie (C03-035) : même règle que la liste des articles suivis.
  const O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  const received = await dbx
    .select({
      date: sql<string>`${O.receivedDate}::text`,
      unitPriceHt: sql<string>`${OL.receivedUnitPriceHt}::text`,
      supplier: schema.suppliers.name,
      invoiceId: O.id,
      invoiceNumber: O.number,
      establishment: schema.establishments.name,
    })
    .from(OL)
    .innerJoin(O, eq(O.id, OL.orderId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(OL.itemId, itemId),
        eq(O.status, "received"),
        sql`${O.receivedDate} is not null and ${OL.receivedQuantity} > 0 and ${OL.receivedUnitPriceHt} is not null`,
        sql`not exists (select 1 from purchase_invoices f where f.purchase_order_id = ${O.id} and f.cancelled_at is null and f.kind = 'invoice')`,
        scope ? inArray(O.establishmentId, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    )
    .orderBy(asc(O.receivedDate), asc(OL.createdAt));
  // Factures fournisseurs lues dans Pennylane (prix ramené à l'unité de stock), intercalées par date.
  const P = schema.pennylaneItemPrices,
    R = schema.pennylaneRecords;
  const pl = await dbx
    .select({
      date: P.invoiceDate,
      unitPriceHt: P.unitPriceHt,
      supplier: P.supplierName,
      invoiceId: P.recordId,
      invoiceNumber: R.number,
      establishment: schema.establishments.name,
    })
    .from(P)
    .innerJoin(R, eq(R.id, P.recordId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.itemId, itemId),
        scope ? inArray(P.establishmentId, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    )
    .orderBy(asc(P.invoiceDate), asc(P.lineIndex));
  const all = [
    ...received.map((r) => ({ ...r, source: "reception" as const })),
    ...rows.map((r) => ({ ...r, source: "facture" as const })),
    ...pl.map((r) => ({
      ...r,
      supplier: r.supplier ?? "Facture Pennylane",
      invoiceNumber: r.invoiceNumber ?? "—",
      source: "pennylane" as const,
    })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const points = all.map((r, i, rows) => ({
    ...r,
    changePct: i > 0 ? (priceChangePct(rows[i - 1]!.unitPriceHt, r.unitPriceHt)?.toFixed(1) ?? null) : null,
  }));
  return { item, points };
}

/**
 * Articles suivis avec dernier prix, prix précédent, variation et nombre de relevés. Les prix viennent des factures saisies, des
 * factures Pennylane et des livraisons reçues (C03-035 : sans facture saisie, la page restait vide pour un restaurant relié à
 * Pennylane). Une livraison dont la facture est saisie ne compte qu'une fois, au prix de la facture.
 */
export async function listTrackedItems(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const scope = ctx.establishmentIds;
  if (scope && !scope.length) return [];
  const within = (col: SQL) =>
    scope
      ? sql`and ${col} in (${sql.join(
          scope.map((x) => sql`${x}::uuid`),
          sql`, `,
        )})`
      : sql``;
  const r = await dbx.execute<{
    item_id: string;
    name: string;
    unit: string;
    category: string;
    n: number;
    date: string;
    price: string;
    supplier: string;
    previous_date: string | null;
    previous_price: string | null;
  }>(sql`
    with releves as (
      select l.item_id, o.received_date as date, l.received_unit_price_ht as price, s.name as supplier, 0 as rang, l.created_at
      from purchase_order_lines l
      join purchase_orders o on o.id = l.order_id
      join suppliers s on s.id = o.supplier_id
      where o.organization_id = ${ctx.organizationId} and o.status = 'received' and o.received_date is not null
        and l.received_quantity > 0 and l.received_unit_price_ht is not null ${within(sql`o.establishment_id`)}
        and not exists (select 1 from purchase_invoices f where f.purchase_order_id = o.id and f.cancelled_at is null
          and f.kind = 'invoice')
      union all
      select l.item_id, f.invoice_date, l.unit_price_ht, s.name, 1, l.created_at
      from purchase_invoice_lines l
      join purchase_invoices f on f.id = l.invoice_id
      join suppliers s on s.id = f.supplier_id
      where f.organization_id = ${ctx.organizationId} and f.cancelled_at is null and f.kind = 'invoice'
        and l.item_id is not null ${within(sql`f.establishment_id`)}
      union all
      select p.item_id, p.invoice_date, p.unit_price_ht, coalesce(p.supplier_name, 'Facture Pennylane'), 2, p.created_at
      from pennylane_item_prices p
      where p.organization_id = ${ctx.organizationId} ${within(sql`p.establishment_id`)}
    ), ordre as (
      -- Le relevé précédent est la ligne suivante du même tri : le chercher par une seconde lecture des relevés coûtait
      -- (articles × relevés), 80 ms pour 95 articles et 13 000 livraisons.
      select item_id, date, price, supplier, count(*) over (partition by item_id)::int as n,
        row_number() over du_plus_recent as pos,
        lead(date) over du_plus_recent as previous_date,
        lead(price) over du_plus_recent as previous_price
      from releves
      window du_plus_recent as (partition by item_id order by date desc, rang desc, created_at desc)
    )
    select i.id as item_id, i.name, i.unit, i.category, a.n, a.date::text as date, a.price::text as price, a.supplier,
      a.previous_date::text as previous_date, a.previous_price::text as previous_price
    from ordre a
    join purchase_items i on i.id = a.item_id and i.organization_id = ${ctx.organizationId} and i.archived_at is null
    where a.pos = 1
    order by i.name`);
  return r.rows.map((x) => ({
    itemId: x.item_id,
    name: x.name,
    unit: x.unit,
    category: x.category,
    purchases: x.n,
    last: { date: x.date, price: x.price, supplier: x.supplier },
    previous: x.previous_price ? { date: x.previous_date!, price: x.previous_price } : null,
    changePct: x.previous_price ? (priceChangePct(x.previous_price, x.price)?.toFixed(1) ?? null) : null,
  }));
}
