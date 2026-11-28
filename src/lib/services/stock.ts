/**
 * ALTAIR Stocks : inventaires physiques datés, valorisés au dernier prix d'achat connu à la date d'inventaire,
 * et consommation réelle entre deux inventaires validés. ALTAIR Menus : fiches techniques et coût matière.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D, Money, compatibleUnits, computeRecipeCost, consumption, inventoryLineValue, parseVatRate, toDecimal,
} from "@/lib/finance";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { listEstablishments } from "./structure";

export class StockError extends Error {}
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ");
const qtyStr = z.string().trim().transform((v) => v.replace(/[\s ]/g, "").replace(",", "."))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v), "Quantité invalide (ex. 2,5)");

export type PriceSource = "facture" | "reception" | "catalogue";
/**
 * Dernier prix unitaire HT par article à une date donnée : dernière facture des établissements indiqués,
 * à défaut le prix catalogue saisi sur la fiche produit (daté au plus tard à cette date).
 */
export async function lastPrices(ctx: AccessContext, establishmentIds: string[], asOf: string | null, itemIds?: string[], dbx: DB = defaultDb) {
  const out = new Map<string, { price: string; date: string; supplier: string; source: PriceSource }>();
  if (!establishmentIds.length || (itemIds && !itemIds.length)) return out;
  const rows = await dbx.select({ itemId: schema.purchaseInvoiceLines.itemId, price: schema.purchaseInvoiceLines.unitPriceHt, date: schema.purchaseInvoices.invoiceDate, supplier: schema.suppliers.name })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(and(
      eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId), inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
      isNull(schema.purchaseInvoices.cancelledAt), eq(schema.purchaseInvoices.kind, "invoice"),
      asOf ? lte(schema.purchaseInvoices.invoiceDate, asOf) : undefined,
      itemIds ? inArray(schema.purchaseInvoiceLines.itemId, itemIds) : sql`${schema.purchaseInvoiceLines.itemId} IS NOT NULL`,
    ))
    .orderBy(desc(schema.purchaseInvoices.invoiceDate), desc(schema.purchaseInvoiceLines.createdAt));
  for (const r of rows) if (r.itemId && !out.has(r.itemId)) out.set(r.itemId, { price: r.price, date: r.date, supplier: r.supplier, source: "facture" });
  // Réceptions de commandes : prix réellement livré, retenu s'il est plus récent que la dernière facture.
  const rec = await dbx.select({ itemId: schema.purchaseOrderLines.itemId, price: schema.purchaseOrderLines.receivedUnitPriceHt, date: schema.purchaseOrders.receivedDate, supplier: schema.suppliers.name, qty: schema.purchaseOrderLines.receivedQuantity })
    .from(schema.purchaseOrderLines).innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
    .where(and(
      eq(schema.purchaseOrders.organizationId, ctx.organizationId), inArray(schema.purchaseOrders.establishmentId, establishmentIds), eq(schema.purchaseOrders.status, "received"),
      sql`${schema.purchaseOrderLines.receivedQuantity} > 0`,
      asOf ? lte(schema.purchaseOrders.receivedDate, asOf) : undefined,
      itemIds ? inArray(schema.purchaseOrderLines.itemId, itemIds) : undefined,
    ))
    .orderBy(desc(schema.purchaseOrders.receivedDate), desc(schema.purchaseOrders.updatedAt));
  const seen = new Set<string>();
  for (const r of rec) {
    if (seen.has(r.itemId) || !r.price || !r.date) continue;
    seen.add(r.itemId);
    const cur = out.get(r.itemId);
    if (!cur || cur.date < r.date) out.set(r.itemId, { price: r.price, date: r.date, supplier: r.supplier, source: "reception" });
  }
  const catalog = await dbx.select({ id: schema.purchaseItems.id, price: schema.purchaseItems.catalogPriceHt, date: schema.purchaseItems.catalogPriceDate, supplier: schema.suppliers.name })
    .from(schema.purchaseItems).leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseItems.defaultSupplierId))
    .where(and(
      eq(schema.purchaseItems.organizationId, ctx.organizationId), sql`${schema.purchaseItems.catalogPriceHt} IS NOT NULL`,
      asOf ? sql`coalesce(${schema.purchaseItems.catalogPriceDate}, '0001-01-01') <= ${asOf}` : undefined,
      itemIds ? inArray(schema.purchaseItems.id, itemIds) : undefined,
    ));
  for (const c of catalog) if (!out.has(c.id)) out.set(c.id, { price: c.price!, date: c.date ?? "", supplier: c.supplier ?? "Prix catalogue", source: "catalogue" });
  return out;
}

async function accessibleEstablishmentIds(ctx: AccessContext, dbx: DB) {
  return (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
}

/** Articles actifs de l'organisation (base des inventaires et des fiches techniques). */
export async function listItems(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  return dbx.select().from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
    .orderBy(asc(schema.purchaseItems.category), asc(sql`lower(${schema.purchaseItems.name})`));
}

/* ───────────── Inventaires ───────────── */

export async function listInventories(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  if (!establishmentIds.length) return [];
  return dbx.select({ inv: schema.inventories, establishmentName: schema.establishments.name, lines: sql<number>`(select count(*)::int from inventory_lines l where l.inventory_id = ${schema.inventories.id})` })
    .from(schema.inventories)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.inventories.establishmentId))
    .where(and(eq(schema.inventories.organizationId, ctx.organizationId), inArray(schema.inventories.establishmentId, establishmentIds)))
    .orderBy(desc(schema.inventories.countDate), desc(schema.inventories.createdAt));
}

export async function createInventory(ctx: AccessContext, input: { establishmentId: string; countDate: string; label?: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = z.object({ establishmentId: z.string().uuid("Établissement obligatoire"), countDate: isoDate, label: z.string().trim().max(80).optional().transform((v) => v || null) }).parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.inventories).values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "inventory.create", entityType: "inventory", entityId: row!.id, after: row });
    return row!;
  });
}

async function loadInventory(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [inv] = await dbx.select().from(schema.inventories).where(and(eq(schema.inventories.id, id), eq(schema.inventories.organizationId, ctx.organizationId)));
  if (!inv) return null;
  await requireEstablishment(ctx, inv.establishmentId, dbx);
  return inv;
}

export async function getInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) return null;
  const [est] = await dbx.select({ name: schema.establishments.name }).from(schema.establishments).where(eq(schema.establishments.id, inv.establishmentId));
  const lines = await dbx.select({ line: schema.inventoryLines, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit, category: schema.purchaseItems.category })
    .from(schema.inventoryLines).innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.inventoryLines.itemId))
    .where(and(eq(schema.inventoryLines.inventoryId, id), eq(schema.inventoryLines.organizationId, ctx.organizationId)))
    .orderBy(asc(schema.purchaseItems.category), asc(schema.purchaseItems.name));
  return { inv, establishmentName: est?.name ?? "", lines };
}

/** Enregistre les quantités comptées d'un brouillon (remplace toutes les lignes ; quantité vide = article non compté). */
export async function saveInventoryCounts(ctx: AccessContext, id: string, counts: { itemId: string; quantity: string }[], dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.");
  if (inv.status !== "draft") throw new StockError("Inventaire déjà validé : il ne peut plus être modifié.");
  const filled = counts.filter((c) => c.quantity.trim() !== "");
  const parsed = filled.map((c, i) => {
    const q = qtyStr.safeParse(c.quantity);
    if (!q.success || !isUuid(c.itemId)) throw new StockError(`Ligne ${i + 1} : quantité invalide (ex. 2,5).`);
    return { itemId: c.itemId, quantity: q.data };
  });
  if (new Set(parsed.map((p) => p.itemId)).size !== parsed.length) throw new StockError("Un article apparaît deux fois.");
  const items = parsed.length ? await dbx.select({ id: schema.purchaseItems.id }).from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, parsed.map((p) => p.itemId)))) : [];
  if (items.length !== parsed.length) throw new StockError("Article inconnu dans cet inventaire.");
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, id));
    if (parsed.length) await tx.insert(schema.inventoryLines).values(parsed.map((p) => ({ organizationId: ctx.organizationId, inventoryId: id, itemId: p.itemId, quantity: p.quantity })));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "inventory.counts_saved", entityType: "inventory", entityId: id, after: { lines: parsed.length } });
  });
  return parsed.length;
}

/** Valide : chaque ligne est valorisée au dernier prix d'achat ≤ date d'inventaire, puis l'inventaire est figé. */
export async function validateInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = await getInventory(ctx, id, dbx);
  if (!data) throw new StockError("Inventaire introuvable.");
  if (data.inv.status !== "draft") throw new StockError("Inventaire déjà validé.");
  if (!data.lines.length) throw new StockError("Aucune quantité saisie.");
  const prices = await lastPrices(ctx, [data.inv.establishmentId], data.inv.countDate, data.lines.map((l) => l.line.itemId), dbx);
  const missing = data.lines.filter((l) => !prices.has(l.line.itemId)).map((l) => l.name);
  if (missing.length) throw new StockError(`Prix d'achat inconnu à cette date pour : ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}. Saisissez la facture correspondante ou retirez ces articles.`);
  let total = Money.zero();
  try {
    await dbx.transaction(async (tx) => {
      for (const l of data.lines) {
        const cost = prices.get(l.line.itemId)!.price;
        const value = inventoryLineValue(l.line.quantity, cost)!;
        total = total.add(value);
        await tx.update(schema.inventoryLines).set({ unitCost: cost, value: value.toFixed() }).where(eq(schema.inventoryLines.id, l.line.id));
      }
      await tx.update(schema.inventories).set({ status: "validated", totalValue: total.toFixed(), validatedBy: ctx.userId, validatedAt: new Date() }).where(eq(schema.inventories.id, id));
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "inventory.validate", entityType: "inventory", entityId: id, after: { totalValue: total.toFixed(), lines: data.lines.length } });
    });
  } catch (e) {
    if (/inventories_validated_day_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? ""))) throw new StockError("Un inventaire est déjà validé pour cet établissement à cette date.");
    throw e;
  }
  return total;
}

export async function deleteDraftInventory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const inv = await loadInventory(ctx, id, dbx);
  if (!inv) throw new StockError("Inventaire introuvable.");
  if (inv.status !== "draft") throw new StockError("Un inventaire validé ne peut pas être supprimé.");
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.inventories).where(eq(schema.inventories.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "inventory.delete_draft", entityType: "inventory", entityId: id, before: inv });
  });
}

/**
 * Consommation réelle entre deux inventaires validés du même établissement, par catégorie :
 * stock initial + achats (factures − avoirs, date dans ]début ; fin]) − stock final.
 */
export async function consumptionBetween(ctx: AccessContext, openingId: string, closingId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const [a, b] = await Promise.all([getInventory(ctx, openingId, dbx), getInventory(ctx, closingId, dbx)]);
  if (!a || !b) throw new StockError("Inventaire introuvable.");
  if (a.inv.status !== "validated" || b.inv.status !== "validated") throw new StockError("Les deux inventaires doivent être validés.");
  if (a.inv.establishmentId !== b.inv.establishmentId) throw new StockError("Les deux inventaires doivent concerner le même établissement.");
  if (a.inv.countDate >= b.inv.countDate) throw new StockError("L'inventaire initial doit précéder l'inventaire final.");
  const purchases = await dbx.select({ kind: schema.purchaseInvoices.kind, category: schema.purchaseInvoiceLines.category, lineHt: schema.purchaseInvoiceLines.lineHt })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .where(and(
      eq(schema.purchaseInvoices.organizationId, ctx.organizationId), eq(schema.purchaseInvoices.establishmentId, a.inv.establishmentId),
      gt(schema.purchaseInvoices.invoiceDate, a.inv.countDate), lte(schema.purchaseInvoices.invoiceDate, b.inv.countDate), isNull(schema.purchaseInvoices.cancelledAt),
    ));
  const cats = new Map<string, { opening: Money; purchases: Money; closing: Money }>();
  const get = (c: string) => { const v = cats.get(c) ?? { opening: Money.zero(), purchases: Money.zero(), closing: Money.zero() }; cats.set(c, v); return v; };
  for (const l of a.lines) get(l.category).opening = get(l.category).opening.add(Money.of(l.line.value ?? "0"));
  for (const l of b.lines) get(l.category).closing = get(l.category).closing.add(Money.of(l.line.value ?? "0"));
  for (const p of purchases) get(p.category).purchases = get(p.category).purchases.add(p.kind === "credit_note" ? Money.of(p.lineHt).negate() : Money.of(p.lineHt));
  const byCategory = [...cats.entries()].map(([category, v]) => ({ category, ...v, consumption: consumption(v.opening, v.purchases, v.closing) }));
  const sum = (k: "opening" | "purchases" | "closing" | "consumption") => Money.sum(byCategory.map((c) => c[k]));
  return { opening: a, closing: b, byCategory, total: { opening: sum("opening"), purchases: sum("purchases"), closing: sum("closing"), consumption: sum("consumption") } };
}

/* ───────────── Fiches techniques ───────────── */

export const COURSES = [
  { code: "entree", label: "Entrée" }, { code: "plat", label: "Plat" }, { code: "dessert", label: "Dessert" },
  { code: "boisson", label: "Boisson" }, { code: "accompagnement", label: "Accompagnement" }, { code: "preparation", label: "Préparation de base" },
] as const;

export const recipeSchema = z.object({
  name: z.string().trim().min(2, "Nom obligatoire").max(120),
  course: z.enum(COURSES.map((c) => c.code) as [string, ...string[]]),
  portions: z.string().trim().transform((v) => v.replace(",", ".")).refine((v) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number.parseFloat(v) > 0, "Nombre de portions invalide"),
  sellingPriceTtc: z.string().optional().transform((v) => (v ? v.replace(/[\s €]/g, "").replace(",", ".") : null))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Prix de vente invalide (ex. 18,50)"),
  vatRate: z.string().trim().default("0.10"),
  method: z.string().trim().max(5000).optional().transform((v) => v || null),
  lines: z.array(z.object({ itemId: z.string().uuid("Ingrédient obligatoire"), quantity: qtyStr, unit: z.string().min(1) })).max(100, "100 ingrédients au maximum"),
});
export type RecipeInput = z.input<typeof recipeSchema>;

async function validateRecipeLines(ctx: AccessContext, lines: { itemId: string; unit: string; quantity: string }[], dbx: DB) {
  if (!lines.length) return;
  const items = await dbx.select({ id: schema.purchaseItems.id, unit: schema.purchaseItems.unit, name: schema.purchaseItems.name }).from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, lines.map((l) => l.itemId))));
  const byId = new Map(items.map((i) => [i.id, i]));
  lines.forEach((l, i) => {
    const it = byId.get(l.itemId);
    if (!it) throw new StockError(`Ingrédient ${i + 1} inconnu.`);
    if (!compatibleUnits(it.unit).includes(l.unit)) throw new StockError(`« ${it.name} » est acheté en ${it.unit} : unité ${l.unit} impossible.`);
    if (toDecimal(l.quantity, "quantité").lte(0)) throw new StockError(`Ingrédient ${i + 1} : quantité nulle.`);
  });
}

export async function saveRecipe(ctx: AccessContext, id: string | null, input: RecipeInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  const data = recipeSchema.parse(input);
  const vat = parseVatRate(data.vatRate);
  await validateRecipeLines(ctx, data.lines, dbx);
  let before: typeof schema.recipes.$inferSelect | undefined;
  if (id) {
    if (!isUuid(id)) throw new StockError("Fiche introuvable.");
    [before] = await dbx.select().from(schema.recipes).where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
    if (!before) throw new StockError("Fiche introuvable.");
  }
  const values = { name: data.name, course: data.course, portions: data.portions, sellingPriceTtc: data.sellingPriceTtc, vatRate: vat.toFixed(4), method: data.method, updatedAt: new Date() };
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = id
        ? await tx.update(schema.recipes).set(values).where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId))).returning()
        : await tx.insert(schema.recipes).values({ ...values, organizationId: ctx.organizationId, createdBy: ctx.userId }).returning();
      await tx.delete(schema.recipeLines).where(eq(schema.recipeLines.recipeId, row!.id));
      if (data.lines.length) await tx.insert(schema.recipeLines).values(data.lines.map((l, i) => ({ organizationId: ctx.organizationId, recipeId: row!.id, position: i + 1, ...l })));
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: id ? "recipe.update" : "recipe.create", entityType: "recipe", entityId: row!.id, before, after: { ...row, lines: data.lines } });
      return row!;
    });
  } catch (e) {
    if (/recipes_org_name_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? ""))) throw new StockError("Une fiche technique porte déjà ce nom.");
    throw e;
  }
}

export async function setRecipeArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (!isUuid(id)) throw new StockError("Fiche introuvable.");
  const r = await dbx.update(schema.recipes).set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId))).returning({ id: schema.recipes.id });
  if (!r.length) throw new StockError("Fiche introuvable.");
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: archived ? "recipe.archive" : "recipe.restore", entityType: "recipe", entityId: id });
}

type RecipeRow = typeof schema.recipes.$inferSelect;
async function costRecipes(ctx: AccessContext, recipes: RecipeRow[], dbx: DB) {
  const ids = recipes.map((r) => r.id);
  const lines = ids.length ? await dbx.select({ line: schema.recipeLines, name: schema.purchaseItems.name, itemUnit: schema.purchaseItems.unit })
    .from(schema.recipeLines).innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.recipeLines.itemId))
    .where(and(eq(schema.recipeLines.organizationId, ctx.organizationId), inArray(schema.recipeLines.recipeId, ids)))
    .orderBy(asc(schema.recipeLines.position)) : [];
  const prices = await lastPrices(ctx, await accessibleEstablishmentIds(ctx, dbx), null, [...new Set(lines.map((l) => l.line.itemId))], dbx);
  return recipes.map((r) => {
    const own = lines.filter((l) => l.line.recipeId === r.id);
    const detailed = own.map((l) => ({ ...l, price: prices.get(l.line.itemId) ?? null }));
    const cost = computeRecipeCost(detailed.map((l) => ({ quantity: l.line.quantity, unit: l.line.unit, itemUnit: l.itemUnit, unitPriceHt: l.price?.price ?? null })), r.portions, r.sellingPriceTtc, r.vatRate);
    return { recipe: r, lines: detailed, cost };
  });
}

export async function listRecipes(ctx: AccessContext, opts: { includeArchived?: boolean } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const rows = await dbx.select().from(schema.recipes)
    .where(and(eq(schema.recipes.organizationId, ctx.organizationId), opts.includeArchived ? undefined : isNull(schema.recipes.archivedAt)))
    .orderBy(asc(schema.recipes.course), asc(sql`lower(${schema.recipes.name})`));
  return costRecipes(ctx, rows, dbx);
}

export async function getRecipe(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  if (!isUuid(id)) return null;
  const [r] = await dbx.select().from(schema.recipes).where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
  return r ? (await costRecipes(ctx, [r], dbx))[0]! : null;
}

/** Seuil indicatif de coût matière au-delà duquel une fiche est signalée (en % du prix de vente HT). */
export const FOOD_COST_ALERT_PCT = new D(32);

/** Articles proposables comme ingrédients, avec leur dernier prix connu (tous établissements accessibles). */
export async function recipeItemOptions(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const items = await listItems(ctx, dbx);
  const prices = await lastPrices(ctx, await accessibleEstablishmentIds(ctx, dbx), null, items.map((i) => i.id), dbx);
  return items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, price: prices.get(i.id)?.price ?? null }));
}
