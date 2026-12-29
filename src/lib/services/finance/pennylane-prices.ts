/**
 * Prix des articles tirés des factures fournisseurs Pennylane (sans saisie) : chaque ligne lue dans Pennylane est reliée
 * à un article (correspondance confirmée, référence, ou libellé très ressemblant), son prix ramené à l'unité de stock,
 * et ce prix devient le dernier prix connu de l'article (`lastPricesUnchecked`, source « pennylane ») : le coût des fiches
 * techniques suit chaque nouvelle facture. Recalculé à chaque synchronisation Pennylane ; une ligne douteuse reste
 * « à confirmer » (une seule fois : la correspondance est retenue pour les factures suivantes).
 * Pennylane reste la comptabilité officielle (lecture seule). Fonctions publiques : permission, filtrage organization_id,
 * contrôle d'établissement, audit pour toute écriture.
 */
import { logged } from "@/lib/fallback";
import { setImmediate } from "node:timers/promises";
import { effectiveLines } from "@/lib/pennylane/invoice-file";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  linkKey,
  looksLikeProduct,
  invoiceLineMatcher,
  priceInStockUnit,
  type ItemForMatch,
} from "@/lib/stock/invoice-line-pricing";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { createProduct } from "@/lib/services/purchasing/products";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { DomainError } from "@/lib/errors";

export class PennylanePriceError extends DomainError {}

type RecordLine = NonNullable<(typeof schema.pennylaneRecords.$inferSelect)["lines"]>[number];

/** Articles actifs avec leurs autres libellés (factures, offres) et références (code-barres, références fournisseur). */
async function itemsForMatch(organizationId: string, dbx: DB): Promise<ItemForMatch[]> {
  const I = schema.purchaseItems;
  const items = await dbx
    .select({
      id: I.id,
      name: I.name,
      unit: I.unit,
      packSize: I.packSize,
      barcode: I.barcode,
      supplierRef: I.supplierRef,
    })
    .from(I)
    .where(and(eq(I.organizationId, organizationId), isNull(I.archivedAt)));
  if (!items.length) return [];
  const labels = await dbx
    .select({ itemId: schema.purchaseInvoiceLines.itemId, label: schema.purchaseInvoiceLines.label })
    .from(schema.purchaseInvoiceLines)
    .where(
      and(
        eq(schema.purchaseInvoiceLines.organizationId, organizationId),
        sql`${schema.purchaseInvoiceLines.itemId} IS NOT NULL`,
      ),
    )
    // Les libellés les plus courants d'abord : le plafond gardait des lignes au hasard, et le rapprochement changeait (C12-113).
    .groupBy(schema.purchaseInvoiceLines.itemId, schema.purchaseInvoiceLines.label)
    .orderBy(sql`count(*) DESC`, schema.purchaseInvoiceLines.itemId, schema.purchaseInvoiceLines.label)
    .limit(5000);
  const offers = await dbx
    .select({
      itemId: schema.supplierOffers.itemId,
      label: schema.supplierOffers.label,
      ref: schema.supplierOffers.supplierRef,
    })
    .from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.organizationId, organizationId), isNull(schema.supplierOffers.archivedAt)));
  const aliases = new Map<string, string[]>(),
    refs = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string | null, v: string | null) => {
    if (!k || !v) return;
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  for (const l of labels) push(aliases, l.itemId, l.label);
  for (const o of offers) {
    push(aliases, o.itemId, o.label);
    push(refs, o.itemId, o.ref);
  }
  return items.map((i) => ({
    id: i.id,
    name: i.name,
    unit: i.unit,
    packSize: i.packSize,
    aliases: aliases.get(i.id) ?? [],
    references: [i.barcode, i.supplierRef, ...(refs.get(i.id) ?? [])].filter((x): x is string => !!x),
  }));
}

async function labelLinks(organizationId: string, dbx: DB) {
  const rows = await dbx
    .select({ key: schema.invoiceLabelLinks.linkKey, itemId: schema.invoiceLabelLinks.itemId })
    .from(schema.invoiceLabelLinks)
    .where(eq(schema.invoiceLabelLinks.organizationId, organizationId));
  return new Map(rows.map((r) => [r.key, r.itemId] as const));
}

/** Factures fournisseurs (montant positif : les avoirs ne donnent pas de prix) dont les lignes ont été lues. */
async function invoicesWithLines(organizationId: string, establishmentId: string, dbx: DB) {
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({
      id: R.id,
      date: R.date,
      supplier: R.thirdParty,
      number: R.number,
      lines: R.lines,
      fileLines: R.fileLines,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        sql`(${R.lines} IS NOT NULL OR ${R.fileLines} IS NOT NULL)`,
        sql`${R.date} IS NOT NULL`,
        sql`coalesce(${R.amount}, 0) >= 0`,
        sql`${R.raw}->>'archived_at' IS NULL`,
      ),
    )
    .orderBy(desc(R.date));
  // Finance lot 1 : lignes lues dans la facture quand Pennylane ne donne ni quantité ni prix unitaire.
  return rows.map(({ fileLines, ...r }) => ({ ...r, lines: effectiveLines({ lines: r.lines, fileLines }) }));
}

/**
 * Recalcule les prix tirés des factures Pennylane d'un établissement (après chaque synchronisation, ou après une
 * correspondance confirmée). Sans contrôle de droits : appelé par la synchronisation ou par une fonction qui a vérifié.
 */
export async function refreshPennylanePricesUnchecked(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
  by: { userId: string | null } = { userId: null },
) {
  const [items, links, invoices] = await Promise.all([
    itemsForMatch(organizationId, dbx),
    labelLinks(organizationId, dbx),
    invoicesWithLines(organizationId, establishmentId, dbx),
  ]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const match = invoiceLineMatcher(items, links);
  const rows: (typeof schema.pennylaneItemPrices.$inferInsert)[] = [];
  let toConfirm = 0,
    unpriced = 0;
  for (const [n, inv] of invoices.entries()) {
    // Les autres demandes passent pendant la relecture de plusieurs années de factures.
    if (n % 50 === 49) await setImmediate();
    (inv.lines ?? []).forEach((line: RecordLine, idx) => {
      const m = match(line, inv.supplier);
      if (m.kind === "a_confirmer") {
        toConfirm++;
        return;
      }
      if (m.kind !== "lie") return;
      const p = priceInStockUnit(line, byId.get(m.itemId)!);
      if (p.quantity === null) {
        unpriced++;
        return;
      }
      rows.push({
        organizationId,
        establishmentId,
        recordId: inv.id,
        lineIndex: idx,
        itemId: m.itemId,
        invoiceDate: inv.date!,
        supplierName: inv.supplier,
        label: line.label.slice(0, 300),
        quantity: p.quantity,
        unitPriceHt: p.unitPriceHt,
        method: m.method,
      });
    });
  }
  const P = schema.pennylaneItemPrices;
  const before = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), eq(P.establishmentId, establishmentId)));
  await dbx.transaction(async (tx) => {
    await tx.delete(P).where(and(eq(P.organizationId, organizationId), eq(P.establishmentId, establishmentId)));
    for (let i = 0; i < rows.length; i += 500) await tx.insert(P).values(rows.slice(i, i + 500));
    await writeAudit(tx, {
      organizationId,
      userId: by.userId,
      action: "pennylane.item_prices_refreshed",
      entityType: "establishment",
      entityId: establishmentId,
      before: { lines: before[0]?.n ?? 0 },
      after: { lines: rows.length, toConfirm, unpriced },
    });
  });
  return { linked: rows.length, toConfirm, unpriced };
}

export interface ReviewRow {
  key: string;
  supplier: string | null;
  label: string;
  occurrences: number;
  lastDate: string;
  quantity: string | null;
  unit: string | null;
  unitPriceHt: string | null;
  lineHt: string | null;
  suggestions: { itemId: string; name: string; unit: string; score: number }[];
}

/** Synthèse pour la page « Prix depuis Pennylane » : lignes reliées, lignes à confirmer (groupées par fournisseur et libellé). */
export async function pennylanePriceReview(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [items, links, invoices] = await Promise.all([
    itemsForMatch(ctx.organizationId, dbx),
    labelLinks(ctx.organizationId, dbx),
    invoicesWithLines(ctx.organizationId, establishmentId, dbx),
  ]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const match = invoiceLineMatcher(items, links);
  const groups = new Map<string, ReviewRow>();
  for (const [n, inv] of invoices.entries()) {
    if (n % 50 === 49) await setImmediate();
    for (const line of inv.lines ?? []) {
      const m = match(line, inv.supplier);
      if (m.kind !== "a_confirmer") continue;
      const key = linkKey(inv.supplier, line.label);
      const g = groups.get(key);
      if (g) {
        g.occurrences++;
        continue;
      } // factures triées de la plus récente à la plus ancienne : la première vue est la dernière
      groups.set(key, {
        key,
        supplier: inv.supplier,
        label: line.label,
        occurrences: 1,
        lastDate: inv.date!,
        quantity: line.quantity,
        unit: line.unit,
        unitPriceHt: line.unitPriceHt,
        lineHt: line.lineHt,
        suggestions: m.suggestions.map((s) => ({
          itemId: s.itemId,
          name: byId.get(s.itemId)!.name,
          unit: byId.get(s.itemId)!.unit,
          score: s.score,
        })),
      });
    }
  }
  const P = schema.pennylaneItemPrices,
    I = schema.purchaseItems;
  // Dernier prix de chaque article, sur toutes les factures : les 2 000 dernières lignes seulement étaient lues, un article
  // acheté avant elles disparaissait de la liste et le compte s'arrêtait à 2 000 (C19-189).
  const mine = and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId));
  const counts = await dbx
    .select({ itemId: P.itemId, n: sql<number>`count(*)::int` })
    .from(P)
    .where(mine)
    .groupBy(P.itemId);
  const lines = new Map(counts.map((c) => [c.itemId, c.n]));
  const linked = await dbx
    .selectDistinctOn([P.itemId], {
      itemId: P.itemId,
      name: I.name,
      unit: I.unit,
      label: P.label,
      supplier: P.supplierName,
      date: P.invoiceDate,
      price: P.unitPriceHt,
      method: P.method,
    })
    .from(P)
    .innerJoin(I, eq(I.id, P.itemId))
    .where(mine)
    // Une ligne offerte (0 €) n'est montrée que si le produit n'a aucun prix payé (C03-287).
    .orderBy(P.itemId, desc(sql`${P.unitPriceHt} > 0`), desc(P.invoiceDate), desc(P.lineIndex), desc(P.recordId));
  return {
    invoices: invoices.length,
    linkedLines: counts.reduce((t, c) => t + c.n, 0),
    latest: linked
      .map((l) => ({ ...l, lines: lines.get(l.itemId) ?? 1 }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr")),
    toConfirm: [...groups.values()].sort(
      (a, b) => b.lastDate.localeCompare(a.lastDate) || b.occurrences - a.occurrences,
    ),
    items: items
      .map((i) => ({ id: i.id, name: i.name, unit: i.unit }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr")),
  };
}

const confirmSchema = z.object({
  establishmentId: z.string().uuid(),
  supplier: z.string().max(300).nullable(),
  label: z.string().trim().min(1).max(300),
  /** null = « pas un produit stocké » (frais, service…). */
  itemId: z.string().uuid().nullable(),
});

/** Confirme une fois pour toutes le libellé d'un fournisseur (vers un article, ou « pas un produit stocké »), puis recalcule. */
async function linkInvoiceLabel(ctx: AccessContext, input: z.input<typeof confirmSchema>, dbx: DB) {
  assertPermission(ctx, "purchases.manage");
  const d = confirmSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.itemId) {
    const [it] = await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.id, d.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
    if (!it) throw new PennylanePriceError("Article introuvable.", { code: "introuvable" });
  }
  const key = linkKey(d.supplier, d.label);
  const L = schema.invoiceLabelLinks;
  await dbx.transaction(async (tx) => {
    const [prev] = await tx
      .select()
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), eq(L.linkKey, key)));
    await tx
      .insert(L)
      .values({
        organizationId: ctx.organizationId,
        linkKey: key,
        supplierName: d.supplier,
        label: d.label,
        itemId: d.itemId,
        createdBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [L.organizationId, L.linkKey],
        set: { itemId: d.itemId, label: d.label, supplierName: d.supplier, createdBy: ctx.userId },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "invoice_label.link",
      entityType: "invoice_label_link",
      entityId: null,
      before: prev ? { itemId: prev.itemId } : null,
      after: { supplier: d.supplier, label: d.label, itemId: d.itemId },
    });
  });
}

export async function confirmInvoiceLabel(
  ctx: AccessContext,
  input: z.input<typeof confirmSchema>,
  dbx: DB = defaultDb,
) {
  await linkInvoiceLabel(ctx, input, dbx);
  return refreshPennylanePricesUnchecked(ctx.organizationId, input.establishmentId, dbx, { userId: ctx.userId });
}

const createSchema = z.object({
  establishmentId: z.string().uuid(),
  supplier: z.string().max(300).nullable(),
  label: z.string().trim().min(1).max(300),
  name: z.string().trim().min(2).max(120),
  unit: z.enum(PURCHASE_UNITS),
  category: z.enum(["food", "beverage"]),
});

/** Crée l'article d'une ligne de facture encore inconnue (nom, unité de stock, catégorie) et relie ce libellé à lui. */
export async function createItemFromInvoiceLabel(
  ctx: AccessContext,
  input: z.input<typeof createSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const d = createSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (!looksLikeProduct(d.label))
    throw new PennylanePriceError("Cette ligne ne ressemble pas à un produit (frais, remise…).");
  // Le produit et son lien ensemble : une coupure laissait le produit seul, et recommencer sous ce nom était refusé (C13-228).
  const itemId = await dbx.transaction(async (tx) => {
    const item = await createProduct(ctx, { name: d.name, unit: d.unit, category: d.category }, tx);
    await linkInvoiceLabel(
      ctx,
      { establishmentId: d.establishmentId, supplier: d.supplier, label: d.label, itemId: item.id },
      tx,
    );
    return item.id;
  });
  // Produit déjà créé : ses prix se relisent aussi à chaque lecture de Pennylane, une panne ici n'est pas un refus (C12-355).
  const res = await refreshPennylanePricesUnchecked(ctx.organizationId, d.establishmentId, dbx, {
    userId: ctx.userId,
  }).catch(logged("prix-pennylane", null));
  return { itemId, ...res };
}
