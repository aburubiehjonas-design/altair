/**
 * Mercuriale déposée dans la Base Achats (v0.238, demande du porteur du 06/12/2026 : « je transfère les mercuriales à jour
 * de chaque fournisseur, cela se met à jour sans doublon ? »). Aperçu puis application sur les prix de la base, reportés chez
 * tous les restaurants abonnés (sauf prix qu'un restaurant a changé lui-même), sans doublon :
 * - rapprochement d'abord par la référence de CE fournisseur dans la base, puis par la désignation exacte ;
 * - référence changée par le fournisseur : son prix unique pour ce produit est repris (référence mise à jour), pas dupliqué ;
 * - produit inconnu : créé une fois dans la base (nom + unité), puis ajouté aux restaurants.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { D, priceRiseStatus, type DecimalInput } from "@/lib/finance";
import { normalizeLabel, variationPct, type PriceListRow } from "@/lib/imports/price-list";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { PlatformActionError } from "./platform";
import { assertCatalogManager, subscriberIds, type Meta, type Tx } from "./platform-catalog-common";
import { addItemsToOrganization, addSuppliersAndOffers, propagateOfferUpdate, type POffer } from "./platform-catalog-suppliers";
import type { PriceBasis, PreviewLine } from "./price-import";
import { PURCHASE_UNITS } from "./purchases";
import { writeAudit } from "./audit";

const I = () => schema.platformCatalogItems;
const O = () => schema.platformCatalogOffers;
const refKey = (r: string | null | undefined) => (r ?? "").trim().toLowerCase();
const unitPriceOf = (o: Pick<POffer, "priceHt" | "contentQuantity">) => new D(o.priceHt).div(o.contentQuantity).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed();

async function loadSupplier(dbx: DB | Tx, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new PlatformActionError("Fournisseur introuvable dans la base.");
  const [s] = await dbx.select().from(schema.platformCatalogSuppliers).where(and(eq(schema.platformCatalogSuppliers.id, id), isNull(schema.platformCatalogSuppliers.archivedAt)));
  if (!s) throw new PlatformActionError("Fournisseur introuvable dans la base.");
  return s;
}

/** Aperçu : chaque ligne rapprochée d'un produit de la base (référence de ce fournisseur, puis désignation), variation au seuil donné. */
export async function previewCatalogPriceListUnscoped(userId: string, supplierId: string, rows: PriceListRow[], basis: PriceBasis, thresholdPct: DecimalInput, dbx: DB = defaultDb): Promise<PreviewLine[]> {
  await assertCatalogManager(userId, dbx);
  await loadSupplier(dbx, supplierId);
  const items = await dbx.select().from(I()).where(isNull(I().archivedAt));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const offers = await dbx.select().from(O()).where(and(eq(O().supplierId, supplierId), isNull(O().archivedAt)));
  const byRef = new Map<string, POffer[]>();
  for (const o of offers) if (o.supplierRef?.trim()) byRef.set(refKey(o.supplierRef), [...(byRef.get(refKey(o.supplierRef)) ?? []), o]);
  const offersOfItem = new Map<string, POffer[]>();
  for (const o of offers) offersOfItem.set(o.itemId, [...(offersOfItem.get(o.itemId) ?? []), o]);
  const byName = new Map<string, typeof items>();
  for (const it of items) { const n = normalizeLabel(it.name); byName.set(n, [...(byName.get(n) ?? []), it]); }
  const used = new Set<string>();
  return rows.map((r): PreviewLine => {
    const refHit = r.ref ? byRef.get(refKey(r.ref)) : undefined;
    const viaRef = refHit && refHit.length === 1 && !used.has(refHit[0]!.itemId) ? itemById.get(refHit[0]!.itemId) ?? null : null;
    let viaName: (typeof items)[number] | null = null;
    if (!viaRef && r.name) {
      const l = (byName.get(normalizeLabel(r.name)) ?? []).filter((x) => !used.has(x.id));
      // Plusieurs fiches du même nom (unités différentes) : celle que ce fournisseur vend déjà, sinon rien (ambigu).
      const sold = l.filter((x) => offersOfItem.has(x.id));
      viaName = l.length === 1 ? l[0]! : sold.length === 1 ? sold[0]! : null;
    }
    const it = viaRef ?? viaName;
    if (it) used.add(it.id);
    const base = { line: r.line, ref: r.ref, name: r.name, rawPrice: r.rawPrice, filePrice: r.price, matchedBy: viaRef ? "ref" : it ? "name" : null, fileUnit: r.unit ?? null,
      item: it ? { id: it.id, name: it.name, unit: it.unit, packSize: it.packSize } : null, proposal: null } as const;
    const mine = it ? offersOfItem.get(it.id) ?? [] : [];
    const current = (viaRef ? refHit![0] : null) ?? mine.find((o) => refKey(o.supplierRef) === refKey(r.ref)) ?? (mine.length === 1 ? mine[0] : null);
    const oldPrice = current ? unitPriceOf(current) : null;
    if (r.price === null) return { ...base, newPrice: null, oldPrice, variation: null, status: "prix_illisible" };
    if (!it) {
      const label = (r.name ?? "").trim();
      const g = guessProductSheet(label, r.unit);
      const proposal = label.length >= 2 && label.length <= 120 ? { name: label, family: g.family, category: g.category, unit: basis === "pack" ? "colis" : g.unit, priceHt: new D(r.price).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed() } : null;
      return { ...base, newPrice: r.price, oldPrice: null, variation: null, status: "non_reconnu", proposal };
    }
    if (basis === "pack" && !it.packSize) return { ...base, newPrice: null, oldPrice, variation: null, status: "sans_colis" };
    const newPrice = (basis === "pack" ? new D(r.price).div(it.packSize!) : new D(r.price)).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed();
    const variation = variationPct(oldPrice, newPrice);
    return { ...base, newPrice, oldPrice, variation, status: priceRiseStatus(oldPrice, newPrice, variation, thresholdPct) };
  });
}

const price = z.string().regex(/^\d{1,13}(\.\d{1,6})?$/, "Prix invalide");
const applySchema = z.object({
  fileName: z.string().trim().max(200),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date d'application invalide"),
  basis: z.enum(["unit", "pack"]).default("unit"),
  lines: z.array(z.object({ itemId: z.string().uuid(), priceHt: price, ref: z.string().trim().max(80).nullable().optional(), offerPriceHt: price.nullable().optional() })).max(5000),
  create: z.array(z.object({ name: z.string().trim().min(2).max(120), unit: z.enum(PURCHASE_UNITS), ref: z.string().trim().max(80).nullable().optional(), priceHt: price })).max(5000).default([]),
}).refine((v) => v.lines.length + v.create.length > 0, "Aucune ligne cochée.");
export type ApplyCatalogPriceListInput = z.input<typeof applySchema>;

/**
 * Applique la mercuriale dans la base : prix existants mis à jour (et reportés chez les restaurants), nouveaux prix et nouveaux
 * produits ajoutés (et copiés chez les restaurants). Rien n'est supprimé : un produit absent du fichier garde son prix.
 */
export async function applyCatalogPriceListUnscoped(userId: string, supplierId: string, input: ApplyCatalogPriceListInput, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertCatalogManager(userId, dbx);
  const data = applySchema.parse(input);
  return dbx.transaction(async (tx) => {
    const supplier = await loadSupplier(tx, supplierId);
    // 1. Produits inconnus : créés une seule fois (même nom + unité déjà dans la base = repris).
    const freshItems: (typeof schema.platformCatalogItems.$inferSelect)[] = [];
    const lines = [...data.lines.map((l) => ({ ...l, ref: l.ref?.trim() || null }))];
    for (const c of data.create) {
      const [same] = await tx.select().from(I()).where(and(isNull(I().archivedAt), eq(I().unit, c.unit), sql`lower(${I().name}) = ${c.name.toLowerCase()}`)).limit(1);
      let id = same?.id;
      if (!id) {
        const g = guessProductSheet(c.name);
        const [row] = await tx.insert(I()).values({ name: c.name, unit: c.unit, category: g.category, family: g.family, updatedBy: userId }).returning();
        freshItems.push(row!); id = row!.id;
      }
      if (!lines.some((l) => l.itemId === id)) lines.push({ itemId: id, priceHt: c.priceHt, ref: c.ref?.trim() || null, offerPriceHt: null });
    }
    if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new PlatformActionError("Un produit apparaît deux fois.");
    const items = new Map((await tx.select().from(I()).where(and(isNull(I().archivedAt), inArray(I().id, lines.map((l) => l.itemId))))).map((i) => [i.id, i]));
    if (items.size !== lines.length) throw new PlatformActionError("Produit introuvable dans la base.");
    // 2. Prix : même référence = mise à jour ; référence changée et un seul prix de ce fournisseur pour ce produit = repris.
    const offers = await tx.select().from(O()).where(and(eq(O().supplierId, supplier.id), isNull(O().archivedAt), inArray(O().itemId, lines.map((l) => l.itemId))));
    const fileRefs = new Set(lines.map((l) => refKey(l.ref)).filter(Boolean));
    const freshOffers: POffer[] = [];
    let updated = 0, unchanged = 0, restaurantsUpdated = 0;
    for (const l of lines) {
      const it = items.get(l.itemId)!;
      const pack = data.basis === "pack" && it.packSize && l.offerPriceHt;
      const values = { supplierRef: l.ref, priceHt: new D(pack ? l.offerPriceHt! : l.priceHt).toFixed(6), contentQuantity: pack ? new D(it.packSize!).toFixed(4) : "1.0000",
        contentUnit: it.unit, packLabel: pack ? (it.packLabel || "Colis").slice(0, 40) : null, priceDate: data.effectiveDate };
      const mine = offers.filter((o) => o.itemId === it.id);
      const c = mine.find((o) => refKey(o.supplierRef) === refKey(l.ref))
        ?? (mine.length === 1 && !fileRefs.has(refKey(mine[0]!.supplierRef)) ? mine[0] : undefined);
      if (!c) {
        const [row] = await tx.insert(O()).values({ ...values, label: null, supplierId: supplier.id, itemId: it.id, updatedBy: userId }).returning();
        freshOffers.push(row!); offers.push(row!);
        continue;
      }
      const after = { ...values, label: c.label };
      if (new D(c.priceHt).eq(after.priceHt) && new D(c.contentQuantity).eq(after.contentQuantity) && refKey(c.supplierRef) === refKey(after.supplierRef) && (c.packLabel ?? null) === after.packLabel) { unchanged++; continue; }
      await tx.update(O()).set({ ...after, updatedBy: userId, updatedAt: new Date() }).where(eq(O().id, c.id));
      restaurantsUpdated += await propagateOfferUpdate(tx, c, after, userId);
      updated++;
    }
    // 3. Nouveautés chez chaque restaurant abonné (fournisseur relié ou ajouté, sauf s'il est masqué).
    let restaurantsAdded = 0;
    if (freshItems.length || freshOffers.length) {
      for (const org of await subscriberIds(tx)) {
        if (freshItems.length) restaurantsAdded += await addItemsToOrganization(tx, org, freshItems, userId);
        const r = await addSuppliersAndOffers(tx, org, supplier.hiddenAt ? [] : [supplier], freshOffers, userId);
        restaurantsAdded += r.offers;
      }
    }
    const out = { updated, unchanged, pricesCreated: freshOffers.length, productsCreated: freshItems.length, restaurantsUpdated, restaurantsAdded };
    await writeAudit(tx, { organizationId: null, userId, action: "platform.catalog_price_list", entityType: "platform_catalog_supplier", entityId: supplier.id, ip: meta.ip,
      after: { fileName: data.fileName, effectiveDate: data.effectiveDate, basis: data.basis, lines: lines.length, ...out } });
    return out;
  });
}

export const previewCatalogPriceList = (...a: Parameters<typeof previewCatalogPriceListUnscoped>) => withoutTenant(() => previewCatalogPriceListUnscoped(...a));
export const applyCatalogPriceList = (...a: Parameters<typeof applyCatalogPriceListUnscoped>) => withoutTenant(() => applyCatalogPriceListUnscoped(...a));
