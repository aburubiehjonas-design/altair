/**
 * Base Achats commune (v0.226, « centrale d'achat » demandée par le porteur le 06/12/2026) : la liste de produits de départ
 * que reçoit chaque nouvel abonné Achats, gérée depuis l'administration ALTAIR (/plateforme/achats) par un super-administrateur
 * ou un « responsable des achats » de la plateforme (users.platform_purchasing, aucun autre accès de l'administration).
 *
 * Règles (ADR-226) :
 * - Produits seulement (nom, unité, catégorie, famille, colis). Fournisseurs et prix pourront s'ajouter plus tard.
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
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { D } from "@/lib/finance";
import { readCatalogueFiles } from "@/lib/imports/supplier-file";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { PlatformAccessError, PlatformActionError } from "./platform";
import { PURCHASE_UNITS } from "./purchases";
import { itemHasHistory } from "./price-import";
import { writeAudit } from "./audit";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Meta = { ip: string | null };
const T = () => schema.platformCatalogItems;
const CATEGORIES = ["food", "beverage", "cleaning_maintenance", "other"] as const;

/** Qui peut gérer la base : super-administrateur ou responsable des achats de la plateforme, compte actif. Relu en base. */
export async function platformPurchasingRole(userId: string | null | undefined, dbx: DB = defaultDb): Promise<"admin" | "purchasing" | null> {
  if (!userId || !z.string().uuid().safeParse(userId).success) return null;
  const [u] = await dbx.select({ admin: schema.users.platformAdmin, buyer: schema.users.platformPurchasing, off: schema.users.disabledAt }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!u || u.off) return null;
  return u.admin ? "admin" : u.buyer ? "purchasing" : null;
}
async function assertCatalogManager(userId: string, dbx: DB) {
  const r = await platformPurchasingRole(userId, dbx);
  if (!r) throw new PlatformAccessError();
  return r;
}

const packSize = z.union([z.string(), z.number()]).optional().nullable()
  .transform((v) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).replace(/\s/g, "").replace(",", ".")))
  .refine((v) => v === null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)), "Contenu du colis invalide (ex. 2,5)");
export const catalogItemSchema = z.object({
  name: z.string().trim().min(2, "Nom du produit obligatoire").max(120),
  unit: z.enum(PURCHASE_UNITS, { error: "Unité inconnue" }),
  category: z.enum(CATEGORIES).default("food"),
  family: z.string().trim().max(60).optional().nullable().transform((v) => v || null),
  packLabel: z.string().trim().max(40).optional().nullable().transform((v) => v || null),
  packSize,
}).transform((v) => ({ ...v, packLabel: v.packSize ? v.packLabel ?? "Colis" : null, packSize: v.packSize ? new D(v.packSize).toFixed(4) : null }));
export type CatalogItemInput = z.input<typeof catalogItemSchema>;
type CatalogRow = typeof schema.platformCatalogItems.$inferSelect;
type Values = Pick<CatalogRow, "name" | "unit" | "category" | "family" | "packLabel" | "packSize">;

export async function listCatalogUnscoped(userId: string, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const rows = await dbx.select().from(T()).where(isNull(T().archivedAt)).orderBy(asc(sql`lower(coalesce(${T().family}, 'zzz'))`), asc(sql`lower(${T().name})`));
  const [subs] = await dbx.select({ n: sql<number>`count(*)::int` }).from(schema.organizations)
    .where(and(isNull(schema.organizations.deletedAt), eq(schema.organizations.isDemo, false), sql`${schema.organizations.modulePacks} ? 'achats'`));
  const linked = await dbx.select({ id: schema.purchaseItems.platformItemId, n: sql<number>`count(*)::int` }).from(schema.purchaseItems)
    .where(and(isNull(schema.purchaseItems.archivedAt), sql`${schema.purchaseItems.platformItemId} IS NOT NULL`)).groupBy(schema.purchaseItems.platformItemId);
  return { items: rows, subscribers: subs?.n ?? 0, restaurantsPerItem: new Map(linked.map((r) => [r.id!, r.n])) };
}

/** Organisations abonnées à Achats (hors démonstration et supprimées). */
async function subscriberIds(tx: Tx): Promise<string[]> {
  const r = await tx.select({ id: schema.organizations.id }).from(schema.organizations)
    .where(and(isNull(schema.organizations.deletedAt), eq(schema.organizations.isDemo, false), sql`${schema.organizations.modulePacks} ? 'achats'`));
  return r.map((x) => x.id);
}

/** Ajoute des produits de la base dans une organisation (sans doublon nom + unité ; un produit identique non relié est relié). */
async function addToOrganization(tx: Tx, organizationId: string, items: CatalogRow[], userId: string | null): Promise<number> {
  let added = 0;
  const I = schema.purchaseItems;
  for (const c of items) {
    const [same] = await tx.select({ id: I.id, link: I.platformItemId }).from(I)
      .where(and(eq(I.organizationId, organizationId), eq(I.unit, c.unit), sql`lower(${I.name}) = ${c.name.toLowerCase()}`)).limit(1);
    if (same) { if (!same.link) await tx.update(I).set({ platformItemId: c.id }).where(eq(I.id, same.id)); continue; }
    await tx.insert(I).values({ organizationId, name: c.name, unit: c.unit, category: c.category, family: c.family, packLabel: c.packLabel, packSize: c.packSize, platformItemId: c.id });
    added++;
  }
  if (added) await writeAudit(tx, { organizationId, userId, action: "product.platform_add", entityType: "organization", entityId: organizationId, after: { added, source: "base_achats_altair" } });
  return added;
}

/** Copie de départ (inscription avec Achats, ou Achats ajouté) : les produits visibles de la base. */
export async function seedOrganizationCatalog(tx: Tx, organizationId: string, userId: string | null): Promise<number> {
  const items = await tx.select().from(T()).where(and(isNull(T().archivedAt), isNull(T().hiddenAt)));
  return items.length ? addToOrganization(tx, organizationId, items, userId) : 0;
}

const same = (a: Values, b: Values) => a.name === b.name && a.unit === b.unit && (a.family ?? null) === (b.family ?? null)
  && (a.packLabel ?? null) === (b.packLabel ?? null) && (a.packSize === null ? b.packSize === null : b.packSize !== null && new D(a.packSize).eq(b.packSize));

/** Reporte une modification chez les abonnés dont le produit relié a encore les anciennes valeurs (non modifié par eux). */
async function propagateUpdate(tx: Tx, before: CatalogRow, after: Values, userId: string): Promise<number> {
  const I = schema.purchaseItems;
  const linked = await tx.select().from(I).where(and(eq(I.platformItemId, before.id), isNull(I.archivedAt)));
  let n = 0;
  for (const it of linked) {
    if (!same({ name: it.name, unit: it.unit, category: it.category, family: it.family, packLabel: it.packLabel, packSize: it.packSize }, before)) continue;
    if (after.unit !== it.unit && await itemHasHistory(tx, it.id)) continue;
    const [clash] = await tx.select({ id: I.id }).from(I).where(and(eq(I.organizationId, it.organizationId), ne(I.id, it.id), eq(I.unit, after.unit), sql`lower(${I.name}) = ${after.name.toLowerCase()}`)).limit(1);
    if (clash) continue;
    await tx.update(I).set({ name: after.name, unit: after.unit, category: after.category, family: after.family, packLabel: after.packLabel, packSize: after.packSize, updatedAt: new Date() }).where(eq(I.id, it.id));
    await writeAudit(tx, { organizationId: it.organizationId, userId, action: "product.update", entityType: "purchase_item", entityId: it.id, before: { name: it.name, unit: it.unit, family: it.family, packLabel: it.packLabel, packSize: it.packSize }, after: { ...after, source: "base_achats_altair" } });
    n++;
  }
  return n;
}

/** Retire un produit supprimé de la base chez les abonnés qui ne l'ont ni modifié, ni utilisé, ni relié à un prix fournisseur. */
async function propagateDelete(tx: Tx, item: CatalogRow, userId: string): Promise<number> {
  const I = schema.purchaseItems, O = schema.supplierOffers;
  const linked = await tx.select().from(I).where(and(eq(I.platformItemId, item.id), isNull(I.archivedAt)));
  let n = 0;
  for (const it of linked) {
    if (!same({ name: it.name, unit: it.unit, category: it.category, family: it.family, packLabel: it.packLabel, packSize: it.packSize }, item)) continue;
    if (await itemHasHistory(tx, it.id)) continue;
    const [offer] = await tx.select({ id: O.id }).from(O).where(and(eq(O.itemId, it.id), isNull(O.archivedAt))).limit(1);
    if (offer) continue;
    await tx.update(I).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(I.id, it.id));
    await writeAudit(tx, { organizationId: it.organizationId, userId, action: "product.archive", entityType: "purchase_item", entityId: it.id, after: { source: "base_achats_altair" } });
    n++;
  }
  return n;
}

async function loadItem(tx: Tx | DB, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new PlatformActionError("Produit introuvable.");
  const [row] = await tx.select().from(T()).where(and(eq(T().id, id), isNull(T().archivedAt)));
  if (!row) throw new PlatformActionError("Produit introuvable ou supprimé.");
  return row;
}
const uniqueViolation = (e: unknown) => /duplicate key|unique constraint|23505/i.test(e instanceof Error ? e.message + String((e as { cause?: unknown }).cause ?? "") : String(e));

export async function createCatalogItemUnscoped(userId: string, input: CatalogItemInput, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const v = catalogItemSchema.parse(input);
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = await tx.insert(T()).values({ ...v, updatedBy: userId }).returning();
      let added = 0;
      for (const org of await subscriberIds(tx)) added += await addToOrganization(tx, org, [row!], userId);
      await writeAudit(tx, { organizationId: null, userId, action: "platform.catalog_create", entityType: "platform_catalog_item", entityId: row!.id, ip: meta.ip, after: { ...v, restaurants: added } });
      return { item: row!, restaurants: added };
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PlatformActionError("Ce produit existe déjà dans la base (même nom et même unité).");
    throw e;
  }
}

export async function updateCatalogItemUnscoped(userId: string, id: string, input: CatalogItemInput, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const v = catalogItemSchema.parse(input);
  try {
    return await dbx.transaction(async (tx) => {
      const before = await loadItem(tx, id);
      const [row] = await tx.update(T()).set({ ...v, updatedBy: userId, updatedAt: new Date() }).where(eq(T().id, id)).returning();
      const restaurants = await propagateUpdate(tx, before, v, userId);
      await writeAudit(tx, { organizationId: null, userId, action: "platform.catalog_update", entityType: "platform_catalog_item", entityId: id, ip: meta.ip, before, after: { ...v, restaurants } });
      return { item: row!, restaurants };
    });
  } catch (e) {
    if (uniqueViolation(e)) throw new PlatformActionError("Un autre produit de la base porte déjà ce nom avec cette unité.");
    throw e;
  }
}

export async function setCatalogItemHiddenUnscoped(userId: string, id: string, hidden: boolean, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  await dbx.transaction(async (tx) => {
    await loadItem(tx, id);
    await tx.update(T()).set({ hiddenAt: hidden ? new Date() : null, updatedBy: userId, updatedAt: new Date() }).where(eq(T().id, id));
    await writeAudit(tx, { organizationId: null, userId, action: hidden ? "platform.catalog_hide" : "platform.catalog_show", entityType: "platform_catalog_item", entityId: id, ip: meta.ip });
  });
}

export async function deleteCatalogItemUnscoped(userId: string, id: string, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  return dbx.transaction(async (tx) => {
    const item = await loadItem(tx, id);
    await tx.update(T()).set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() }).where(eq(T().id, id));
    const restaurants = await propagateDelete(tx, item, userId);
    await writeAudit(tx, { organizationId: null, userId, action: "platform.catalog_delete", entityType: "platform_catalog_item", entityId: id, ip: meta.ip, before: item, after: { restaurants } });
    return { restaurants };
  });
}

/** Produits lus dans les fichiers déposés : un par nom + unité, colis le plus fréquent, famille du fichier sinon devinée. */
export function catalogFromFiles(files: { name: string; bytes: Uint8Array }[]): Values[] {
  let articles: ReturnType<typeof readCatalogueFiles>["articles"];
  try { articles = readCatalogueFiles(files).articles; } catch (e) { throw new PlatformActionError(e instanceof Error ? e.message : "Fichier illisible."); }
  const byKey = new Map<string, { v: Values; packs: Map<string, number> }>();
  for (const a of articles) {
    if (!(PURCHASE_UNITS as readonly string[]).includes(a.unit)) continue;
    const name = a.name.trim().slice(0, 120);
    if (name.length < 2) continue;
    const k = `${name.toLowerCase()}|${a.unit}`;
    const g = guessProductSheet(name);
    const cur = byKey.get(k) ?? { v: { name, unit: a.unit, category: g.category, family: (a.family ?? g.family ?? null)?.slice(0, 60) ?? null, packLabel: null, packSize: null }, packs: new Map() };
    if (a.packSize && a.packLabel) { const pk = `${a.packLabel.slice(0, 40)}|${new D(a.packSize).toFixed(4)}`; cur.packs.set(pk, (cur.packs.get(pk) ?? 0) + 1); }
    if (!cur.v.family && a.family) cur.v.family = a.family.slice(0, 60);
    byKey.set(k, cur);
  }
  return [...byKey.values()].map(({ v, packs }) => {
    const best = [...packs].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (best) { const [label, size] = best.split("|"); v.packLabel = label!; v.packSize = size!; }
    return v;
  });
}

/** Import dans la base : ajoute les nouveaux produits, met à jour les existants ; `replace` supprime ceux absents des fichiers. */
export async function importCatalogUnscoped(userId: string, files: { name: string; bytes: Uint8Array }[], opts: { replace: boolean; fileName: string }, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const rows = catalogFromFiles(files);
  if (!rows.length) throw new PlatformActionError("Aucun produit reconnu dans ces fichiers (export produits, références ou articles).");
  return dbx.transaction(async (tx) => {
    const current = await tx.select().from(T()).where(isNull(T().archivedAt));
    const byKey = new Map(current.map((c) => [`${c.name.toLowerCase()}|${c.unit}`, c]));
    const seen = new Set<string>();
    const fresh: CatalogRow[] = [];
    let updated = 0, restaurantsUpdated = 0, removed = 0, restaurantsRemoved = 0;
    for (const v of rows) {
      const k = `${v.name.toLowerCase()}|${v.unit}`;
      seen.add(k);
      const c = byKey.get(k);
      if (!c) { const [row] = await tx.insert(T()).values({ ...v, updatedBy: userId }).returning(); fresh.push(row!); byKey.set(k, row!); continue; }
      const next: Values = { ...v, name: c.name, family: v.family ?? c.family, packLabel: v.packLabel ?? c.packLabel, packSize: v.packSize ?? c.packSize, category: c.category };
      if (same(next, c)) continue;
      await tx.update(T()).set({ ...next, updatedBy: userId, updatedAt: new Date() }).where(eq(T().id, c.id));
      restaurantsUpdated += await propagateUpdate(tx, c, next, userId);
      updated++;
    }
    if (opts.replace) {
      for (const c of current) {
        if (seen.has(`${c.name.toLowerCase()}|${c.unit}`)) continue;
        await tx.update(T()).set({ archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() }).where(eq(T().id, c.id));
        restaurantsRemoved += await propagateDelete(tx, c, userId);
        removed++;
      }
    }
    let restaurantsAdded = 0;
    if (fresh.length) for (const org of await subscriberIds(tx)) restaurantsAdded += await addToOrganization(tx, org, fresh, userId);
    const out = { created: fresh.length, updated, removed, restaurantsAdded, restaurantsUpdated, restaurantsRemoved };
    await writeAudit(tx, { organizationId: null, userId, action: "platform.catalog_import", entityType: "platform_catalog", entityId: null, ip: meta.ip, after: { fileName: opts.fileName.slice(0, 200), replace: opts.replace, ...out } });
    return out;
  });
}

/** Responsables des achats de la plateforme (réservé au super-administrateur). */
export async function listCatalogManagersUnscoped(adminUserId: string, dbx: DB = defaultDb) {
  if ((await platformPurchasingRole(adminUserId, dbx)) !== "admin") throw new PlatformAccessError();
  return dbx.select({ id: schema.users.id, email: schema.users.email, name: schema.users.displayName }).from(schema.users)
    .where(and(eq(schema.users.platformPurchasing, true), isNull(schema.users.disabledAt))).orderBy(asc(schema.users.email));
}

export async function setCatalogManagerUnscoped(adminUserId: string, email: string, on: boolean, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  if ((await platformPurchasingRole(adminUserId, dbx)) !== "admin") throw new PlatformAccessError();
  const e = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new PlatformActionError("Adresse e-mail invalide.");
  return dbx.transaction(async (tx) => {
    const [u] = await tx.select({ id: schema.users.id, admin: schema.users.platformAdmin }).from(schema.users).where(and(sql`lower(${schema.users.email}) = ${e}`, isNull(schema.users.disabledAt))).limit(1);
    if (!u) throw new PlatformActionError("Aucun compte actif avec cette adresse : la personne crée d'abord son compte ALTAIR.");
    await tx.update(schema.users).set({ platformPurchasing: on }).where(eq(schema.users.id, u.id));
    await writeAudit(tx, { organizationId: null, userId: adminUserId, action: on ? "platform.purchasing_grant" : "platform.purchasing_revoke", entityType: "user", entityId: u.id, ip: meta.ip, after: { email: e } });
    return u.id;
  });
}

/** Points d'entrée : la base est commune à tous les restaurants, ces traitements traversent volontairement les organisations. */
export const listCatalog = (...a: Parameters<typeof listCatalogUnscoped>) => withoutTenant(() => listCatalogUnscoped(...a));
export const createCatalogItem = (...a: Parameters<typeof createCatalogItemUnscoped>) => withoutTenant(() => createCatalogItemUnscoped(...a));
export const updateCatalogItem = (...a: Parameters<typeof updateCatalogItemUnscoped>) => withoutTenant(() => updateCatalogItemUnscoped(...a));
export const setCatalogItemHidden = (...a: Parameters<typeof setCatalogItemHiddenUnscoped>) => withoutTenant(() => setCatalogItemHiddenUnscoped(...a));
export const deleteCatalogItem = (...a: Parameters<typeof deleteCatalogItemUnscoped>) => withoutTenant(() => deleteCatalogItemUnscoped(...a));
export const importCatalog = (...a: Parameters<typeof importCatalogUnscoped>) => withoutTenant(() => importCatalogUnscoped(...a));
export const listCatalogManagers = (...a: Parameters<typeof listCatalogManagersUnscoped>) => withoutTenant(() => listCatalogManagersUnscoped(...a));
export const setCatalogManager = (...a: Parameters<typeof setCatalogManagerUnscoped>) => withoutTenant(() => setCatalogManagerUnscoped(...a));
