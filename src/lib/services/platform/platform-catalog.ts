/**
 * Base Achats commune (v0.226, « centrale d'achat » demandée par le porteur le 06/12/2026) : la liste de produits de départ
 * que reçoit chaque nouvel abonné Achats, gérée depuis l'administration ALTAIR (/plateforme/achats) par un super-administrateur
 * ou un « responsable des achats » de la plateforme (users.platform_purchasing, aucun autre accès de l'administration).
 *
 * Règles (ADR-226) :
 * - Produits (nom, unité, catégorie, famille, colis) ; depuis v0.227 aussi fournisseurs et prix (platform-catalog-suppliers.ts, ADR-227).
 * - Inscription avec Achats, ou Achats ajouté plus tard : les produits visibles sont copiés dans le restaurant
 *   (purchase_items.platform_item_id), sans écraser un produit de même nom et même unité.
 * - Ajout dans la base : ajouté aussi chez chaque abonné Achats.
 * - Modification : reportée chez un abonné tant qu'il n'a pas modifié ce produit (mêmes valeurs qu'avant) ; un changement
 *   d'unité seulement si le produit n'a encore servi nulle part (commande, facture, inventaire, fiche technique…).
 * - Masquer : plus proposé aux nouveaux abonnés ; les restaurants qui l'ont le gardent.
 * - Supprimer : retiré aussi des restaurants qui ne l'ont ni modifié ni utilisé et qui n'ont aucun prix fournisseur dessus.
 * - Import d'un fichier (exports produits / références / articles) : ajoute et met à jour ; « remplacer » supprime ce qui manque.
 * Chaque action est au journal d'audit de la plateforme ; chaque restaurant touché reçoit sa ligne d'audit.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { productVatField, suggestProductVat } from "@/lib/purchasing/product-vat";
import { withoutTenant } from "@/lib/db/tenant";
import { D } from "@/lib/finance";
import { readCatalogueFiles } from "@/lib/imports/supplier-file";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  CATALOG_CATEGORIES,
  assertCatalogManager,
  platformPurchasingRole,
  subscriberIds,
  uniqueViolation,
  type Meta,
  type Tx,
} from "@/lib/services/platform/platform-catalog-common";
import {
  SHARED_SUPPLIER_FIELDS,
  addItemsToOrganization,
  addSuppliersAndOffers,
  listOrganizationSuppliersUnscoped,
  setOrganizationSuppliersUnscoped,
  createCatalogSupplierUnscoped,
  deleteCatalogOfferUnscoped,
  deleteCatalogSupplierUnscoped,
  listCatalogSuppliersUnscoped,
  saveCatalogOfferUnscoped,
  setCatalogOfferRestaurantsUnscoped,
  offerHiddenRestaurantsUnscoped,
  setOfferHiddenRestaurantsUnscoped,
  supplierHiddenRestaurantsUnscoped,
  setSupplierHiddenRestaurantsUnscoped,
  setSupplierForAccountUnscoped,
  setAccountOfferPriceUnscoped,
  supplierAccountsUnscoped,
  setCatalogSupplierHiddenUnscoped,
  updateCatalogSupplierUnscoped,
  archiveOffersOfItem,
  catalogSupplierSchema,
  mergeSupplier,
  propagateOfferDelete,
  propagateOfferUpdate,
  propagateSupplierUpdate,
  sameField,
  supplierValuesOf,
  type POffer,
  type PSupplier,
  type SupplierValues,
} from "@/lib/services/platform/platform-catalog-suppliers";
import { todayParis } from "@/lib/services/platform/platform-catalog-common";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases";
import { itemHasHistory } from "@/lib/services/purchasing/price-import";
import { resolveFamily } from "@/lib/purchasing/families";
import { writeAudit } from "@/lib/services/core/audit";

const T = () => schema.platformCatalogItems;
const CATEGORIES = CATALOG_CATEGORIES;
export { platformPurchasingRole };
export type { CatalogSupplierInput } from "@/lib/services/platform/platform-catalog-suppliers";
export { NET_UNITS, PACK_CHOICES } from "@/lib/services/platform/platform-catalog-suppliers";

const packSize = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((v) =>
    v === undefined || v === null || String(v).trim() === "" ? null : String(v).replace(/\s/g, "").replace(",", "."),
  )
  .refine(
    (v) => v === null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)),
    "Contenu du colis invalide (ex. 2,5)",
  );
export const catalogItemSchema = z
  .object({
    name: z.string().trim().min(2, "Nom du produit obligatoire").max(120),
    unit: z.enum(PURCHASE_UNITS, { error: "Unité inconnue" }),
    category: z.enum(CATEGORIES).default("food"),
    family: z
      .string()
      .trim()
      .max(60)
      .optional()
      .nullable()
      .transform((v) => v || null),
    packLabel: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    packSize,
    /** Taux de TVA (v0.290) : absent = inchangé, vide = à choisir. */
    vatRate: productVatField,
  })
  .transform((v) => ({
    ...v,
    packLabel: v.packSize ? (v.packLabel ?? "Colis") : null,
    packSize: v.packSize ? new D(v.packSize).toFixed(4) : null,
  }));
export type CatalogItemInput = z.input<typeof catalogItemSchema>;
type CatalogRow = typeof schema.platformCatalogItems.$inferSelect;
type Values = Pick<CatalogRow, "name" | "unit" | "category" | "family" | "packLabel" | "packSize">;

export async function listCatalogUnscoped(userId: string, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const rows = await dbx
    .select()
    .from(T())
    .where(isNull(T().archivedAt))
    .orderBy(asc(sql`lower(coalesce(${T().family}, 'zzz'))`), asc(sql`lower(${T().name})`));
  const [subs] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.organizations)
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        sql`${schema.organizations.modulePacks} ? 'achats'`,
      ),
    );
  const linked = await dbx
    .select({ id: schema.purchaseItems.platformItemId, n: sql<number>`count(*)::int` })
    .from(schema.purchaseItems)
    .where(and(isNull(schema.purchaseItems.archivedAt), sql`${schema.purchaseItems.platformItemId} IS NOT NULL`))
    .groupBy(schema.purchaseItems.platformItemId);
  return { items: rows, subscribers: subs?.n ?? 0, restaurantsPerItem: new Map(linked.map((r) => [r.id!, r.n])) };
}

const addToOrganization = addItemsToOrganization;

const same = (a: Values, b: Values) =>
  a.name === b.name &&
  a.unit === b.unit &&
  (a.family ?? null) === (b.family ?? null) &&
  (a.packLabel ?? null) === (b.packLabel ?? null) &&
  (a.packSize === null ? b.packSize === null : b.packSize !== null && new D(a.packSize).eq(b.packSize));

/** Reporte une modification chez les abonnés dont le produit relié a encore les anciennes valeurs (non modifié par eux). */
async function propagateUpdate(tx: Tx, before: CatalogRow, after: Values, userId: string): Promise<number> {
  const I = schema.purchaseItems;
  const linked = await tx
    .select()
    .from(I)
    .where(and(eq(I.platformItemId, before.id), isNull(I.archivedAt)));
  let n = 0;
  for (const it of linked) {
    if (
      !same(
        {
          name: it.name,
          unit: it.unit,
          category: it.category,
          family: it.family,
          packLabel: it.packLabel,
          packSize: it.packSize,
        },
        before,
      )
    )
      continue;
    if (after.unit !== it.unit && (await itemHasHistory(tx, it.id))) continue;
    const [clash] = await tx
      .select({ id: I.id })
      .from(I)
      .where(
        and(
          eq(I.organizationId, it.organizationId),
          ne(I.id, it.id),
          eq(I.unit, after.unit),
          sql`lower(${I.name}) = ${after.name.toLowerCase()}`,
        ),
      )
      .limit(1);
    if (clash) continue;
    await tx
      .update(I)
      .set({
        name: after.name,
        unit: after.unit,
        category: after.category,
        family: after.family,
        packLabel: after.packLabel,
        packSize: after.packSize,
        updatedAt: new Date(),
      })
      .where(eq(I.id, it.id));
    await writeAudit(tx, {
      organizationId: it.organizationId,
      userId,
      action: "product.update",
      entityType: "purchase_item",
      entityId: it.id,
      before: { name: it.name, unit: it.unit, family: it.family, packLabel: it.packLabel, packSize: it.packSize },
      after: { ...after, source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

const sameRate = (a: string | null, b: string | null) => (a === null ? b === null : b !== null && new D(a).eq(b));
/** Reporte le taux de TVA d'un produit de la base chez les restaurants qui ont encore l'ancien taux ou aucun (v0.290). */
async function propagateVat(tx: Tx, before: CatalogRow, rate: string | null, userId: string): Promise<number> {
  if (sameRate(before.vatRate, rate)) return 0;
  const I = schema.purchaseItems;
  const linked = await tx
    .select({ id: I.id, org: I.organizationId, vat: I.vatRate })
    .from(I)
    .where(and(eq(I.platformItemId, before.id), isNull(I.archivedAt)));
  let n = 0;
  for (const it of linked) {
    if (it.vat !== null && !sameRate(it.vat, before.vatRate)) continue;
    await tx.update(I).set({ vatRate: rate, updatedAt: new Date() }).where(eq(I.id, it.id));
    await writeAudit(tx, {
      organizationId: it.org,
      userId,
      action: "product.vat",
      entityType: "purchase_item",
      entityId: it.id,
      before: { vatRate: it.vat },
      after: { vatRate: rate, source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

/**
 * Propose un taux aux produits de la base qui n'en ont pas (v0.290) : alimentaire 5,5 %, boisson alcoolisée 20 %, autre
 * boisson 5,5 %, entretien et autres 20 %. Chaque taux reste modifiable ; reporté chez les restaurants sans taux.
 */
export async function fillCatalogVatUnscoped(userId: string, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(T())
      .where(and(isNull(T().archivedAt), isNull(T().vatRate)));
    let restaurants = 0;
    const byRate = new Map<string, number>();
    for (const r of rows) {
      const rate = suggestProductVat(r.category, r.name, r.family);
      await tx.update(T()).set({ vatRate: rate, updatedBy: userId, updatedAt: new Date() }).where(eq(T().id, r.id));
      restaurants += await propagateVat(tx, r, rate, userId);
      byRate.set(rate, (byRate.get(rate) ?? 0) + 1);
    }
    const out = { filled: rows.length, restaurants, byRate: Object.fromEntries(byRate) };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_vat_fill",
      entityType: "platform_catalog",
      entityId: null,
      ip: meta.ip,
      after: out,
    });
    return out;
  });
}

/** Retire un produit supprimé de la base chez les abonnés qui ne l'ont ni modifié, ni utilisé, ni relié à un prix fournisseur. */
async function propagateDelete(tx: Tx, item: CatalogRow, userId: string): Promise<number> {
  const I = schema.purchaseItems,
    O = schema.supplierOffers;
  const linked = await tx
    .select()
    .from(I)
    .where(and(eq(I.platformItemId, item.id), isNull(I.archivedAt)));
  let n = 0;
  for (const it of linked) {
    if (
      !same(
        {
          name: it.name,
          unit: it.unit,
          category: it.category,
          family: it.family,
          packLabel: it.packLabel,
          packSize: it.packSize,
        },
        item,
      )
    )
      continue;
    if (await itemHasHistory(tx, it.id)) continue;
    const [offer] = await tx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.itemId, it.id), isNull(O.archivedAt)))
      .limit(1);
    if (offer) continue;
    await tx.update(I).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(I.id, it.id));
    await writeAudit(tx, {
      organizationId: it.organizationId,
      userId,
      action: "product.archive",
      entityType: "purchase_item",
      entityId: it.id,
      after: { source: "base_achats_altair" },
    });
    n++;
  }
  return n;
}

async function loadItem(tx: Tx | DB, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new PlatformActionError("Produit introuvable.");
  const [row] = await tx
    .select()
    .from(T())
    .where(and(eq(T().id, id), isNull(T().archivedAt)));
  if (!row) throw new PlatformActionError("Produit introuvable ou supprimé.");
  return row;
}

/** Famille ramenée à une famille existante de la base si elle lui ressemble (v0.259 : pas de doublon ni de faute). */
async function catalogFamily(dbx: DB | Tx, family: string | null) {
  if (!family) return null;
  const rows = await dbx.selectDistinct({ f: T().family }).from(T()).where(isNull(T().archivedAt));
  return resolveFamily(
    family,
    rows.map((r) => r.f),
  );
}

export async function createCatalogItemUnscoped(
  userId: string,
  input: CatalogItemInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const parsed = catalogItemSchema.parse(input);
  const v = { ...parsed, family: await catalogFamily(dbx, parsed.family) };
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = await tx
        .insert(T())
        .values({ ...v, updatedBy: userId })
        .returning();
      let added = 0;
      for (const org of await subscriberIds(tx)) added += await addToOrganization(tx, org, [row!], userId);
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.catalog_create",
        entityType: "platform_catalog_item",
        entityId: row!.id,
        ip: meta.ip,
        after: { ...v, restaurants: added },
      });
      return { item: row!, restaurants: added };
    });
  } catch (e) {
    if (uniqueViolation(e))
      throw new PlatformActionError("Ce produit existe déjà dans la base (même nom et même unité).");
    throw e;
  }
}

export async function updateCatalogItemUnscoped(
  userId: string,
  id: string,
  input: CatalogItemInput,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const parsed = catalogItemSchema.parse(input);
  const v = { ...parsed, family: await catalogFamily(dbx, parsed.family) };
  try {
    return await dbx.transaction(async (tx) => {
      const before = await loadItem(tx, id);
      const [row] = await tx
        .update(T())
        .set({ ...v, updatedBy: userId, updatedAt: new Date() })
        .where(eq(T().id, id))
        .returning();
      const restaurants =
        (await propagateUpdate(tx, before, v, userId)) +
        (v.vatRate !== undefined ? await propagateVat(tx, before, v.vatRate, userId) : 0);
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.catalog_update",
        entityType: "platform_catalog_item",
        entityId: id,
        ip: meta.ip,
        before,
        after: { ...v, restaurants },
      });
      return { item: row!, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e))
      throw new PlatformActionError("Un autre produit de la base porte déjà ce nom avec cette unité.");
    throw e;
  }
}

/**
 * Ranger plusieurs produits dans une même famille d'un coup (v0.315, demande du porteur du 10/12/2026 : « mettre plusieurs
 * produits dans une seule et même famille en cochant les produits »). Chaque produit suit la même règle qu'une modification
 * une à une (report chez les restaurants qui n'ont pas changé le champ, journal d'audit). Famille vide = « Sans famille ».
 */
export async function setCatalogItemsFamilyUnscoped(
  userId: string,
  ids: string[],
  family: string | null,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const list = [...new Set(ids)].filter((id) => z.string().uuid().safeParse(id).success).slice(0, 2000);
  if (!list.length) throw new PlatformActionError("Cochez au moins un produit.");
  const target = await catalogFamily(
    dbx,
    z
      .string()
      .trim()
      .max(60)
      .parse(family ?? "") || null,
  );
  const rows = await dbx
    .select()
    .from(T())
    .where(and(inArray(T().id, list), isNull(T().archivedAt)));
  let changed = 0,
    restaurants = 0;
  for (const r of rows) {
    if ((r.family ?? null) === target) continue;
    const res = await updateCatalogItemUnscoped(
      userId,
      r.id,
      {
        name: r.name,
        unit: r.unit as CatalogItemInput["unit"],
        category: r.category as CatalogItemInput["category"],
        family: target,
        packLabel: r.packLabel,
        packSize: r.packSize,
      },
      meta,
      dbx,
    );
    changed++;
    restaurants += res.restaurants;
  }
  return { family: target, changed, restaurants };
}

export async function setCatalogItemHiddenUnscoped(
  userId: string,
  id: string,
  hidden: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  await dbx.transaction(async (tx) => {
    await loadItem(tx, id);
    await tx
      .update(T())
      .set({ hiddenAt: hidden ? new Date() : null, updatedBy: userId, updatedAt: new Date() })
      .where(eq(T().id, id));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: hidden ? "platform.catalog_hide" : "platform.catalog_show",
      entityType: "platform_catalog_item",
      entityId: id,
      ip: meta.ip,
    });
  });
}

export async function deleteCatalogItemUnscoped(
  userId: string,
  id: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const item = await loadItem(tx, id);
    await archiveOffersOfItem(tx, id, userId);
    await tx
      .update(T())
      .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
      .where(eq(T().id, id));
    const restaurants = await propagateDelete(tx, item, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_delete",
      entityType: "platform_catalog_item",
      entityId: id,
      ip: meta.ip,
      before: item,
      after: { restaurants },
    });
    return { restaurants };
  });
}

type ReadFiles = ReturnType<typeof readCatalogueFiles>;
function readFiles(files: { name: string; bytes: Uint8Array }[]): ReadFiles {
  try {
    return readCatalogueFiles(files);
  } catch (e) {
    throw new PlatformActionError(e instanceof Error ? e.message : "Fichier illisible.");
  }
}
const itemName = (n: string) => n.trim().slice(0, 120);
const itemKey = (name: string, unit: string) => `${itemName(name).toLowerCase()}|${unit}`;
function itemsFromArticles(articles: ReadFiles["articles"]): Values[] {
  const byKey = new Map<string, { v: Values; packs: Map<string, number> }>();
  for (const a of articles) {
    if (!(PURCHASE_UNITS as readonly string[]).includes(a.unit)) continue;
    const name = itemName(a.name);
    if (name.length < 2) continue;
    const k = itemKey(name, a.unit);
    const g = guessProductSheet(name);
    const cur = byKey.get(k) ?? {
      v: {
        name,
        unit: a.unit as Values["unit"],
        category: g.category,
        family: (a.family ?? g.family ?? null)?.slice(0, 60) ?? null,
        packLabel: null,
        packSize: null,
      },
      packs: new Map(),
    };
    if (a.packSize && a.packLabel) {
      const pk = `${a.packLabel.slice(0, 40)}|${new D(a.packSize).toFixed(4)}`;
      cur.packs.set(pk, (cur.packs.get(pk) ?? 0) + 1);
    }
    if (!cur.v.family && a.family) cur.v.family = a.family.slice(0, 60);
    byKey.set(k, cur);
  }
  return [...byKey.values()].map(({ v, packs }) => {
    const best = [...packs].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (best) {
      const [label, size] = best.split("|");
      v.packLabel = label!;
      v.packSize = size!;
    }
    return v;
  });
}

const sameSupplier = (a: SupplierValues, b: SupplierValues) =>
  SHARED_SUPPLIER_FIELDS.every((f) => sameField(f, a[f], b[f]));
const refOf = (r: string | null | undefined) => (r ?? "").trim().toLowerCase();

/**
 * Import dans la base (v0.226, étendu v0.227) : produits, fournisseurs (export fournisseurs, planning) et prix (références,
 * articles). Ajoute et met à jour, chez les abonnés aussi ; « remplacer » supprime les produits absents et, pour chaque
 * fournisseur présent dans les fichiers, ses prix absents. Un fournisseur absent des fichiers est gardé.
 */
export async function importCatalogUnscoped(
  userId: string,
  files: { name: string; bytes: Uint8Array }[],
  opts: { replace: boolean; fileName: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertCatalogManager(userId, dbx);
  const file = readFiles(files);
  const rows = itemsFromArticles(file.articles);
  if (!rows.length && !file.suppliers.length)
    throw new PlatformActionError(
      "Aucun produit ni fournisseur reconnu dans ces fichiers (exports fournisseurs, planning, produits, références ou articles).",
    );
  return dbx.transaction(async (tx) => {
    // 1. Produits
    const current = await tx.select().from(T()).where(isNull(T().archivedAt));
    const byKey = new Map(current.map((c) => [itemKey(c.name, c.unit), c]));
    const seen = new Set<string>();
    const fresh: CatalogRow[] = [];
    let updated = 0,
      restaurantsUpdated = 0,
      removed = 0,
      restaurantsRemoved = 0;
    for (const v of rows) {
      const k = itemKey(v.name, v.unit);
      seen.add(k);
      const c = byKey.get(k);
      if (!c) {
        const [row] = await tx
          .insert(T())
          .values({ ...v, updatedBy: userId })
          .returning();
        fresh.push(row!);
        byKey.set(k, row!);
        continue;
      }
      const next: Values = {
        ...v,
        name: c.name,
        family: v.family ?? c.family,
        packLabel: v.packLabel ?? c.packLabel,
        packSize: v.packSize ?? c.packSize,
        category: c.category,
      };
      if (same(next, c)) continue;
      await tx
        .update(T())
        .set({ ...next, updatedBy: userId, updatedAt: new Date() })
        .where(eq(T().id, c.id));
      restaurantsUpdated += await propagateUpdate(tx, c, next, userId);
      updated++;
    }
    if (opts.replace && rows.length) {
      for (const c of current) {
        if (seen.has(itemKey(c.name, c.unit))) continue;
        restaurantsRemoved += await archiveOffersOfItem(tx, c.id, userId);
        await tx
          .update(T())
          .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
          .where(eq(T().id, c.id));
        restaurantsRemoved += await propagateDelete(tx, c, userId);
        removed++;
      }
    }
    // 2. Fournisseurs (numéro client et contact du fichier jamais partagés)
    const S = schema.platformCatalogSuppliers,
      O = schema.platformCatalogOffers;
    const suppliersNow = await tx.select().from(S).where(isNull(S.archivedAt));
    const sByName = new Map(suppliersNow.map((r) => [r.name.toLowerCase(), r]));
    const sid = new Map<string, string>();
    const freshSuppliers: PSupplier[] = [];
    const skipped: string[] = [];
    let suppliersUpdated = 0;
    for (const s of file.suppliers) {
      const parsed = catalogSupplierSchema.safeParse(supplierValuesOf(s));
      if (!parsed.success) {
        skipped.push(s.name);
        continue;
      }
      const c = sByName.get(parsed.data.name.toLowerCase());
      if (!c) {
        const [row] = await tx
          .insert(S)
          .values({ ...parsed.data, updatedBy: userId })
          .returning();
        freshSuppliers.push(row!);
        sByName.set(row!.name.toLowerCase(), row!);
        sid.set(s.key, row!.id);
        continue;
      }
      sid.set(s.key, c.id);
      const next = mergeSupplier(c, parsed.data, !!s.planning);
      if (sameSupplier(next, c)) continue;
      const [row] = await tx
        .update(S)
        .set({ ...next, updatedBy: userId, updatedAt: new Date() })
        .where(eq(S.id, c.id))
        .returning();
      restaurantsUpdated += await propagateSupplierUpdate(tx, c, next, userId);
      sByName.set(row!.name.toLowerCase(), row!);
      suppliersUpdated++;
    }
    // 3. Prix : prix du colis et son contenu si l'article est au colis, sinon 1 × unité du produit.
    const wanted = new Map<
      string,
      {
        supplierId: string;
        item: CatalogRow;
        supplierRef: string | null;
        label: string | null;
        priceHt: string;
        contentQuantity: string;
        packLabel: string | null;
      }
    >();
    for (const a of file.articles) {
      const supplierId = sid.get(a.supplierKey),
        item = byKey.get(itemKey(a.name, a.unit));
      if (!supplierId || !item || item.archivedAt) continue;
      const pack = a.packSize && a.packPriceHt && new D(a.packSize).gt(0);
      const ref = a.ref?.trim().slice(0, 60) || null;
      wanted.set(`${supplierId}|${item.id}|${refOf(ref)}`, {
        supplierId,
        item,
        supplierRef: ref,
        label: null,
        priceHt: new D(pack ? a.packPriceHt! : a.unitPriceHt).toFixed(6),
        contentQuantity: pack ? new D(a.packSize!).toFixed(4) : "1.0000",
        packLabel: pack ? (a.packLabel || "Colis").slice(0, 40) : null,
      });
    }
    const supplierIdsWithPrices = [...new Set([...wanted.values()].map((w) => w.supplierId))];
    const offersNow = supplierIdsWithPrices.length
      ? await tx
          .select()
          .from(O)
          .where(and(isNull(O.archivedAt), inArray(O.supplierId, supplierIdsWithPrices)))
      : [];
    const oByKey = new Map(offersNow.map((o) => [`${o.supplierId}|${o.itemId}|${refOf(o.supplierRef)}`, o]));
    const freshOffers: POffer[] = [];
    const keptOffers = new Set<string>();
    let pricesUpdated = 0,
      pricesRemoved = 0;
    const date = todayParis();
    for (const [k, w] of wanted) {
      const values = {
        supplierRef: w.supplierRef,
        label: w.label,
        priceHt: w.priceHt,
        contentQuantity: w.contentQuantity,
        contentUnit: w.item.unit,
        packLabel: w.packLabel,
        priceDate: date,
      };
      const c = oByKey.get(k);
      if (!c) {
        const [row] = await tx
          .insert(O)
          .values({ ...values, supplierId: w.supplierId, itemId: w.item.id, updatedBy: userId })
          .returning();
        freshOffers.push(row!);
        keptOffers.add(row!.id);
        continue;
      }
      keptOffers.add(c.id);
      if (
        new D(c.priceHt).eq(values.priceHt) &&
        new D(c.contentQuantity).eq(values.contentQuantity) &&
        (c.packLabel ?? null) === values.packLabel &&
        c.contentUnit === values.contentUnit
      )
        continue;
      await tx
        .update(O)
        .set({ ...values, updatedBy: userId, updatedAt: new Date() })
        .where(eq(O.id, c.id));
      restaurantsUpdated += await propagateOfferUpdate(tx, c, values, userId);
      pricesUpdated++;
    }
    if (opts.replace) {
      for (const o of offersNow) {
        if (keptOffers.has(o.id)) continue;
        await tx
          .update(O)
          .set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
          .where(eq(O.id, o.id));
        restaurantsRemoved += await propagateOfferDelete(tx, o, userId);
        pricesRemoved++;
      }
    }
    // 4. Nouveautés chez chaque abonné : produits, puis fournisseurs et prix.
    let restaurantsAdded = 0;
    if (fresh.length || freshSuppliers.length || freshOffers.length) {
      for (const org of await subscriberIds(tx)) {
        if (fresh.length) restaurantsAdded += await addToOrganization(tx, org, fresh, userId);
        const r = await addSuppliersAndOffers(tx, org, freshSuppliers, freshOffers, userId);
        restaurantsAdded += r.suppliers + r.offers;
      }
    }
    const out = {
      created: fresh.length,
      updated,
      removed,
      suppliersCreated: freshSuppliers.length,
      suppliersUpdated,
      pricesCreated: freshOffers.length,
      pricesUpdated,
      pricesRemoved,
      restaurantsAdded,
      restaurantsUpdated,
      restaurantsRemoved,
      skipped,
    };
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.catalog_import",
      entityType: "platform_catalog",
      entityId: null,
      ip: meta.ip,
      after: { fileName: opts.fileName.slice(0, 200), replace: opts.replace, ...out, skipped: skipped.length },
    });
    return out;
  });
}

/** Responsables des achats de la plateforme (réservé au super-administrateur). */
export async function listCatalogManagersUnscoped(adminUserId: string, dbx: DB = defaultDb) {
  if ((await platformPurchasingRole(adminUserId, dbx)) !== "admin") throw new PlatformAccessError();
  return dbx
    .select({ id: schema.users.id, email: schema.users.email, name: schema.users.displayName })
    .from(schema.users)
    .where(and(eq(schema.users.platformPurchasing, true), isNull(schema.users.disabledAt)))
    .orderBy(asc(schema.users.email));
}

export async function setCatalogManagerUnscoped(
  adminUserId: string,
  email: string,
  on: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  if ((await platformPurchasingRole(adminUserId, dbx)) !== "admin") throw new PlatformAccessError();
  const e = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new PlatformActionError("Adresse e-mail invalide.");
  return dbx.transaction(async (tx) => {
    const [u] = await tx
      .select({ id: schema.users.id, admin: schema.users.platformAdmin })
      .from(schema.users)
      .where(and(sql`lower(${schema.users.email}) = ${e}`, isNull(schema.users.disabledAt)))
      .limit(1);
    if (!u)
      throw new PlatformActionError(
        "Aucun compte actif avec cette adresse : la personne crée d'abord son compte ALTAIR.",
      );
    await tx.update(schema.users).set({ platformPurchasing: on }).where(eq(schema.users.id, u.id));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: on ? "platform.purchasing_grant" : "platform.purchasing_revoke",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
      after: { email: e },
    });
    return u.id;
  });
}

/** Points d'entrée : la base est commune à tous les restaurants, ces traitements traversent volontairement les organisations. */
export const listCatalog = (...a: Parameters<typeof listCatalogUnscoped>) =>
  withoutTenant(() => listCatalogUnscoped(...a));
export const createCatalogItem = (...a: Parameters<typeof createCatalogItemUnscoped>) =>
  withoutTenant(() => createCatalogItemUnscoped(...a));
export const updateCatalogItem = (...a: Parameters<typeof updateCatalogItemUnscoped>) =>
  withoutTenant(() => updateCatalogItemUnscoped(...a));
export const setCatalogItemsFamily = (...a: Parameters<typeof setCatalogItemsFamilyUnscoped>) =>
  withoutTenant(() => setCatalogItemsFamilyUnscoped(...a));
export const setCatalogItemHidden = (...a: Parameters<typeof setCatalogItemHiddenUnscoped>) =>
  withoutTenant(() => setCatalogItemHiddenUnscoped(...a));
export const deleteCatalogItem = (...a: Parameters<typeof deleteCatalogItemUnscoped>) =>
  withoutTenant(() => deleteCatalogItemUnscoped(...a));
export const importCatalog = (...a: Parameters<typeof importCatalogUnscoped>) =>
  withoutTenant(() => importCatalogUnscoped(...a));
export const listCatalogManagers = (...a: Parameters<typeof listCatalogManagersUnscoped>) =>
  withoutTenant(() => listCatalogManagersUnscoped(...a));
export const setCatalogManager = (...a: Parameters<typeof setCatalogManagerUnscoped>) =>
  withoutTenant(() => setCatalogManagerUnscoped(...a));
export const listCatalogSuppliers = (...a: Parameters<typeof listCatalogSuppliersUnscoped>) =>
  withoutTenant(() => listCatalogSuppliersUnscoped(...a));
export const createCatalogSupplier = (...a: Parameters<typeof createCatalogSupplierUnscoped>) =>
  withoutTenant(() => createCatalogSupplierUnscoped(...a));
export const updateCatalogSupplier = (...a: Parameters<typeof updateCatalogSupplierUnscoped>) =>
  withoutTenant(() => updateCatalogSupplierUnscoped(...a));
export const setCatalogSupplierHidden = (...a: Parameters<typeof setCatalogSupplierHiddenUnscoped>) =>
  withoutTenant(() => setCatalogSupplierHiddenUnscoped(...a));
export const deleteCatalogSupplier = (...a: Parameters<typeof deleteCatalogSupplierUnscoped>) =>
  withoutTenant(() => deleteCatalogSupplierUnscoped(...a));
export const saveCatalogOffer = (...a: Parameters<typeof saveCatalogOfferUnscoped>) =>
  withoutTenant(() => saveCatalogOfferUnscoped(...a));
export const setCatalogOfferRestaurants = (...a: Parameters<typeof setCatalogOfferRestaurantsUnscoped>) =>
  withoutTenant(() => setCatalogOfferRestaurantsUnscoped(...a));
export const fillCatalogVat = (...a: Parameters<typeof fillCatalogVatUnscoped>) =>
  withoutTenant(() => fillCatalogVatUnscoped(...a));
export const offerHiddenRestaurants = (...a: Parameters<typeof offerHiddenRestaurantsUnscoped>) =>
  withoutTenant(() => offerHiddenRestaurantsUnscoped(...a));
export const setOfferHiddenRestaurants = (...a: Parameters<typeof setOfferHiddenRestaurantsUnscoped>) =>
  withoutTenant(() => setOfferHiddenRestaurantsUnscoped(...a));
export const supplierHiddenRestaurants = (...a: Parameters<typeof supplierHiddenRestaurantsUnscoped>) =>
  withoutTenant(() => supplierHiddenRestaurantsUnscoped(...a));
export const setSupplierHiddenRestaurants = (...a: Parameters<typeof setSupplierHiddenRestaurantsUnscoped>) =>
  withoutTenant(() => setSupplierHiddenRestaurantsUnscoped(...a));
export const supplierAccounts = (...a: Parameters<typeof supplierAccountsUnscoped>) =>
  withoutTenant(() => supplierAccountsUnscoped(...a));
export const setSupplierForAccount = (...a: Parameters<typeof setSupplierForAccountUnscoped>) =>
  withoutTenant(() => setSupplierForAccountUnscoped(...a));
export const setAccountOfferPrice = (...a: Parameters<typeof setAccountOfferPriceUnscoped>) =>
  withoutTenant(() => setAccountOfferPriceUnscoped(...a));
export const deleteCatalogOffer = (...a: Parameters<typeof deleteCatalogOfferUnscoped>) =>
  withoutTenant(() => deleteCatalogOfferUnscoped(...a));
export const listOrganizationSuppliers = (...a: Parameters<typeof listOrganizationSuppliersUnscoped>) =>
  withoutTenant(() => listOrganizationSuppliersUnscoped(...a));
export const setOrganizationSuppliers = (...a: Parameters<typeof setOrganizationSuppliersUnscoped>) =>
  withoutTenant(() => setOrganizationSuppliersUnscoped(...a));
