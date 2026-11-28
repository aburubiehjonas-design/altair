/**
 * Import d'une mercuriale fournisseur : aperçu (rapprochement des produits, variations) puis application
 * des prix catalogue, historisée dans catalog_price_changes et auditée. Aucun envoi vers le fournisseur.
 */
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { PRICE_ALERT_PCT, normalizeLabel, variationPct, type PriceListRow } from "@/lib/imports/price-list";
import { writeAudit } from "./audit";
import { lastPrices } from "./stock";
import { listEstablishments } from "./structure";

export class PriceImportError extends Error {}

export type PriceBasis = "unit" | "pack";
export type PreviewStatus = "hausse_forte" | "hausse" | "baisse" | "identique" | "nouveau" | "non_reconnu" | "prix_illisible" | "sans_colis";
export interface PreviewLine {
  line: number; ref: string | null; name: string | null; rawPrice: string;
  item: { id: string; name: string; unit: string; packSize: string | null } | null;
  matchedBy: "ref" | "name" | null;
  /** Prix HT par unité de stock issu du fichier. */
  newPrice: string | null;
  /** Dernier prix connu (facture, réception ou catalogue). */
  oldPrice: string | null;
  variation: D | null;
  status: PreviewStatus;
}

async function loadSupplier(ctx: AccessContext, id: string, dbx: DB) {
  if (!z.string().uuid().safeParse(id).success) throw new PriceImportError("Fournisseur introuvable.");
  const [s] = await dbx.select().from(schema.suppliers).where(and(eq(schema.suppliers.id, id), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!s) throw new PriceImportError("Fournisseur introuvable.");
  return s;
}

const statusOf = (oldPrice: string | null, newPrice: string, v: D | null): PreviewStatus =>
  oldPrice === null ? "nouveau" : v === null ? (new D(newPrice).isZero() ? "identique" : "hausse") : v.gt(PRICE_ALERT_PCT) ? "hausse_forte" : v.gt(0) ? "hausse" : v.lt(0) ? "baisse" : "identique";

/** Rapproche chaque ligne d'un produit (référence fournisseur, puis désignation) et calcule la variation. */
export async function previewPriceList(ctx: AccessContext, supplierId: string, rows: PriceListRow[], basis: PriceBasis, dbx: DB = defaultDb): Promise<PreviewLine[]> {
  assertPermission(ctx, "stock.manage");
  await loadSupplier(ctx, supplierId, dbx);
  const items = await dbx.select().from(schema.purchaseItems).where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)));
  const byRef = new Map<string, typeof items>(), byName = new Map<string, typeof items>();
  for (const it of items) {
    if (it.supplierRef && (!it.defaultSupplierId || it.defaultSupplierId === supplierId)) { const k = it.supplierRef.trim().toLowerCase(); byRef.set(k, [...(byRef.get(k) ?? []), it]); }
    const n = normalizeLabel(it.name); byName.set(n, [...(byName.get(n) ?? []), it]);
  }
  const est = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const prices = await lastPrices(ctx, est, null, items.map((i) => i.id), dbx, { preferNewerCatalog: true });
  const used = new Set<string>();
  return rows.map((r) => {
    const refHit = r.ref ? byRef.get(r.ref.trim().toLowerCase()) : undefined;
    const nameHit = r.name ? byName.get(normalizeLabel(r.name)) : undefined;
    // Un rapprochement ambigu (plusieurs produits) ou déjà pris par une autre ligne n'est pas retenu.
    const pick = (l: typeof items | undefined) => (l && l.length === 1 && !used.has(l[0]!.id) ? l[0]! : null);
    const byR = pick(refHit), it = byR ?? pick(nameHit);
    const matchedBy = byR ? "ref" : it ? "name" : null;
    if (it) used.add(it.id);
    const base = { line: r.line, ref: r.ref, name: r.name, rawPrice: r.rawPrice, matchedBy, item: it ? { id: it.id, name: it.name, unit: it.unit, packSize: it.packSize } : null } as const;
    const oldPrice = it ? prices.get(it.id)?.price ?? null : null;
    if (r.price === null) return { ...base, newPrice: null, oldPrice, variation: null, status: "prix_illisible" };
    if (!it) return { ...base, newPrice: r.price, oldPrice: null, variation: null, status: "non_reconnu" };
    if (basis === "pack" && !it.packSize) return { ...base, newPrice: null, oldPrice, variation: null, status: "sans_colis" };
    const newPrice = (basis === "pack" ? new D(r.price).div(it.packSize!) : new D(r.price)).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed();
    const variation = variationPct(oldPrice, newPrice);
    return { ...base, newPrice, oldPrice, variation, status: statusOf(oldPrice, newPrice, variation) };
  });
}

const applySchema = z.object({
  fileName: z.string().trim().max(200),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date d'application invalide"),
  lines: z.array(z.object({ itemId: z.string().uuid(), priceHt: z.string().regex(/^\d{1,13}(\.\d{1,6})?$/, "Prix invalide"), ref: z.string().trim().max(80).nullable().optional() })).min(1, "Aucune ligne cochée.").max(5000),
});
export type ApplyPriceListInput = z.input<typeof applySchema>;

/** Applique les prix cochés comme prix catalogue du produit, et rattache le fournisseur et sa référence s'ils manquent. */
export async function applyPriceList(ctx: AccessContext, supplierId: string, input: ApplyPriceListInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const supplier = await loadSupplier(ctx, supplierId, dbx);
  const data = applySchema.parse(input);
  if (new Set(data.lines.map((l) => l.itemId)).size !== data.lines.length) throw new PriceImportError("Un produit apparaît deux fois.");
  const ids = data.lines.map((l) => l.itemId);
  const items = new Map((await dbx.select().from(schema.purchaseItems).where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, ids)))).map((i) => [i.id, i]));
  if (items.size !== ids.length) throw new PriceImportError("Produit introuvable.");
  const est = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);
  const prices = await lastPrices(ctx, est, null, ids, dbx, { preferNewerCatalog: true });
  let up = 0, strong = 0;
  await dbx.transaction(async (tx) => {
    for (const l of data.lines) {
      const it = items.get(l.itemId)!;
      const oldPrice = prices.get(it.id)?.price ?? null;
      const v = variationPct(oldPrice, l.priceHt);
      if (v?.gt(PRICE_ALERT_PCT)) strong++;
      if (v?.gt(0)) up++;
      await tx.update(schema.purchaseItems).set({
        catalogPriceHt: l.priceHt, catalogPriceDate: data.effectiveDate, updatedAt: new Date(),
        defaultSupplierId: it.defaultSupplierId ?? supplier.id,
        supplierRef: it.supplierRef ?? (l.ref && (!it.defaultSupplierId || it.defaultSupplierId === supplier.id) ? l.ref : null),
      }).where(eq(schema.purchaseItems.id, it.id));
      await tx.insert(schema.catalogPriceChanges).values({
        organizationId: ctx.organizationId, itemId: it.id, supplierId: supplier.id, oldPriceHt: oldPrice, newPriceHt: l.priceHt,
        effectiveDate: data.effectiveDate, source: "import", fileName: data.fileName || null, createdBy: ctx.userId,
      });
    }
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "price_list.apply", entityType: "supplier", entityId: supplier.id,
      after: { fileName: data.fileName, effectiveDate: data.effectiveDate, lines: data.lines.length, increases: up, strongIncreases: strong } });
  });
  return { applied: data.lines.length, increases: up, strongIncreases: strong };
}

/** Changements de prix récents (alertes et historique). */
export async function recentPriceChanges(ctx: AccessContext, opts: { since: string; supplierId?: string; limit?: number }, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const rows = await dbx.select({ c: schema.catalogPriceChanges, item: { id: schema.purchaseItems.id, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit }, supplier: schema.suppliers.name })
    .from(schema.catalogPriceChanges)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.catalogPriceChanges.itemId))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.catalogPriceChanges.supplierId))
    .where(and(eq(schema.catalogPriceChanges.organizationId, ctx.organizationId), gte(schema.catalogPriceChanges.effectiveDate, opts.since),
      opts.supplierId ? eq(schema.catalogPriceChanges.supplierId, opts.supplierId) : undefined))
    .orderBy(desc(schema.catalogPriceChanges.effectiveDate), desc(schema.catalogPriceChanges.createdAt))
    .limit(opts.limit ?? 200);
  return rows.map((r) => ({ ...r, variation: variationPct(r.c.oldPriceHt, r.c.newPriceHt) }));
}
