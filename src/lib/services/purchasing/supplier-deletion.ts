/**
 * Supprimer un ou plusieurs fournisseurs avec leurs données (v0.354).
 *
 * Effacé : mercuriale (prix et leur historique), historique des variations de prix, numéros client de chaque
 * établissement, commandes types, planning (jours de livraison, franco, heure limite), logo et coordonnées.
 * Gardé : les commandes, réceptions, factures, avoirs et demandes de prix déjà passés. Ce sont des pièces comptables
 * et des traces HACCP : un fournisseur qui en a reste seulement comme nom (« Metro (supprimé le 12/12/2026) »),
 * archivé et invisible partout ailleurs. Un fournisseur sans aucun historique est effacé entièrement.
 * Les produits restent (fiches techniques, inventaires) : seul leur prix chez ce fournisseur disparaît.
 */
import { allFor } from "@/lib/db/concurrency";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class SupplierDeletionError extends DomainError {}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const MAX = 200;

/** Ce qui sera effacé pour un fournisseur, et l'historique gardé. */
export type SupplierDeletionLine = {
  id: string;
  name: string;
  /** Prix de sa mercuriale (actifs ou archivés). */
  prices: number;
  /** Lignes d'historique de ces prix et variations de prix. */
  priceHistory: number;
  customerRefs: number;
  templates: number;
  hasLogo: boolean;
  hasPlanning: boolean;
  /** Pièces passées gardées (commandes, réceptions, factures, avoirs, demandes de prix, registres). */
  history: number;
  /** « delete » : effacé entièrement ; « keep-name » : seul son nom reste pour l'historique. */
  mode: "delete" | "keep-name";
};

export type SupplierDeletionPreview = {
  lines: SupplierDeletionLine[];
  totals: {
    suppliers: number;
    prices: number;
    priceHistory: number;
    customerRefs: number;
    templates: number;
    logos: number;
    /** Bons en brouillon, qui ne pourront plus partir, et commandes encore attendues (C03-308). */
    drafts: number;
    pending: number;
    /** Demandes d'avoir non soldées et montant HT encore à récupérer : l'adresse e-mail part avec le fournisseur (CMD-341). */
    credits: number;
    creditsHt: string;
    history: number;
  };
};

const idsSchema = z
  .array(z.string().uuid("Fournisseur inconnu."))
  .min(1, "Cochez au moins un fournisseur.")
  .max(MAX, `${MAX} fournisseurs au plus à la fois.`);

/**
 * Un fournisseur sert à tous les établissements de la société : seul quelqu'un qui a accès à chacun d'eux peut le supprimer.
 */
async function assertAllEstablishments(ctx: AccessContext, dbx: DB | Tx) {
  const ests = await dbx
    .select({ id: schema.establishments.id })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  if (ctx.establishmentIds !== null && ests.some((e) => !ctx.establishmentIds!.includes(e.id)))
    throw new SupplierDeletionError(
      "Ces fournisseurs servent à tous vos établissements : seul un responsable de tous les établissements peut les supprimer.",
    );
  for (const e of ests) await requireEstablishment(ctx, e.id, dbx as DB);
}

async function countBy(dbx: DB | Tx, table: PgTable & { supplierId: AnyPgColumn }, ids: string[]) {
  const rows = await dbx
    .select({ id: table.supplierId, n: count() })
    .from(table)
    .where(inArray(table.supplierId, ids))
    .groupBy(table.supplierId);
  return new Map(rows.filter((r) => r.id).map((r) => [String(r.id), Number(r.n)]));
}

/** Tables d'historique : jamais effacées, elles gardent le fournisseur sous son nom. */
const HISTORY = () => [
  schema.purchaseInvoices,
  schema.purchaseOrders,
  schema.creditRequests,
  schema.receptionControls,
  schema.priceRequestSuppliers,
  schema.purchaseOrderGroups,
  schema.registerEntries,
  schema.fixedAssets,
  schema.mailDocuments,
];

async function buildPreview(
  ctx: AccessContext,
  ids: string[],
  dbx: DB | Tx,
  lock: boolean,
): Promise<SupplierDeletionPreview> {
  const S = schema.suppliers;
  let q = dbx
    .select({
      id: S.id,
      name: S.name,
      deliveryDays: S.deliveryDays,
      minOrderHt: S.minOrderHt,
      orderCutoff: S.orderCutoff,
      deletedAt: S.deletedAt,
    })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.id, ids)))
    .$dynamic();
  if (lock) q = q.for("update");
  const sups = (await q).filter((x) => !x.deletedAt);
  if (sups.length !== ids.length)
    throw new SupplierDeletionError("Un des fournisseurs cochés n'existe plus : rechargez la page.");
  const offerRows = await dbx
    .select({ id: schema.supplierOffers.id, supplierId: schema.supplierOffers.supplierId })
    .from(schema.supplierOffers)
    .where(inArray(schema.supplierOffers.supplierId, ids));
  const offerIds = offerRows.map((o) => o.id);
  const offerPriceRows = offerIds.length
    ? await dbx
        .select({ offerId: schema.supplierOfferPrices.offerId, n: count() })
        .from(schema.supplierOfferPrices)
        .where(inArray(schema.supplierOfferPrices.offerId, offerIds))
        .groupBy(schema.supplierOfferPrices.offerId)
    : [];
  const offerSupplier = new Map(offerRows.map((o) => [o.id, o.supplierId]));
  const [changes, refs, templates, logos] = await allFor(dbx, [
    () => countBy(dbx, schema.catalogPriceChanges, ids),
    () => countBy(dbx, schema.supplierCustomerRefs, ids),
    () => countBy(dbx, schema.orderTemplates, ids),
    () => countBy(dbx, schema.supplierLogos, ids),
  ]);
  const history = new Map<string, number>();
  for (const t of HISTORY())
    for (const [id, n] of await countBy(dbx, t, ids)) history.set(id, (history.get(id) ?? 0) + n);
  const lines = sups
    .map((x): SupplierDeletionLine => {
      const prices = offerRows.filter((o) => o.supplierId === x.id).length;
      const priceHistory =
        offerPriceRows.filter((r) => offerSupplier.get(r.offerId) === x.id).reduce((a, r) => a + Number(r.n), 0) +
        (changes.get(x.id) ?? 0);
      const h = history.get(x.id) ?? 0;
      return {
        id: x.id,
        name: x.name,
        prices,
        priceHistory,
        customerRefs: refs.get(x.id) ?? 0,
        templates: templates.get(x.id) ?? 0,
        hasLogo: (logos.get(x.id) ?? 0) > 0,
        hasPlanning: x.deliveryDays.length > 0 || !!x.minOrderHt || !!x.orderCutoff,
        history: h,
        mode: h > 0 ? "keep-name" : "delete",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const sum = (k: "prices" | "priceHistory" | "customerRefs" | "templates" | "history") =>
    lines.reduce((a, l) => a + l[k], 0);
  const [open] = await dbx
    .select({
      drafts: sql<number>`(count(*) filter (where ${schema.purchaseOrders.status} = 'draft'))::int`,
      pending: sql<number>`(count(*) filter (where ${schema.purchaseOrders.status} in ('sent', 'confirmed')))::int`,
    })
    .from(schema.purchaseOrders)
    .where(
      and(eq(schema.purchaseOrders.organizationId, ctx.organizationId), inArray(schema.purchaseOrders.supplierId, ids)),
    );
  const C = schema.creditRequests;
  const [claims] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      ht: sql<string>`coalesce(sum(greatest(${C.totalHt} - coalesce(${C.creditedHt}, 0), 0)), 0)::text`,
    })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.supplierId, ids),
        inArray(C.status, ["open", "sent", "partial"]),
      ),
    );
  return {
    lines,
    totals: {
      credits: claims!.n,
      creditsHt: claims!.ht,
      drafts: open!.drafts,
      pending: open!.pending,
      suppliers: lines.length,
      prices: sum("prices"),
      priceHistory: sum("priceHistory"),
      customerRefs: sum("customerRefs"),
      templates: sum("templates"),
      logos: lines.filter((l) => l.hasLogo).length,
      history: sum("history"),
    },
  };
}

/** Montre ce qui sera supprimé, sans rien changer. */
export async function previewSupplierDeletion(
  ctx: AccessContext,
  rawIds: string[],
  dbx: DB = defaultDb,
): Promise<SupplierDeletionPreview> {
  assertPermission(ctx, "purchases.manage");
  const ids = [...new Set(idsSchema.parse(rawIds))];
  await assertAllEstablishments(ctx, dbx);
  return buildPreview(ctx, ids, dbx, false);
}

/** « Metro (supprimé le 12/12/2026) », libère le nom pour un nouveau fournisseur du même nom. */
export function deletedName(name: string, at: Date, taken: (n: string) => boolean): string {
  const day = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(at);
  const base = `${name} (supprimé le ${day})`;
  if (!taken(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const n = `${name} (supprimé le ${day}, ${i})`;
    if (!taken(n)) return n;
  }
  return `${base} ${at.getTime()}`;
}

/**
 * Supprime définitivement les fournisseurs cochés et leurs données. `expected` : le nombre de prix annoncé à l'écran ;
 * s'il a changé entre-temps (import en cours), rien n'est supprimé et la fenêtre se met à jour.
 */
export async function deleteSuppliers(
  ctx: AccessContext,
  rawIds: string[],
  opts: { confirm: boolean; expectedPrices?: number; ip?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  if (opts.confirm !== true) throw new SupplierDeletionError("Confirmez la suppression.");
  const ids = [...new Set(idsSchema.parse(rawIds))];
  return dbx.transaction(async (tx) => {
    await assertAllEstablishments(ctx, tx);
    const p = await buildPreview(ctx, ids, tx, true);
    if (opts.expectedPrices !== undefined && opts.expectedPrices !== p.totals.prices)
      throw new SupplierDeletionError(
        "Les prix de ces fournisseurs ont changé entre-temps : vérifiez à nouveau avant de supprimer.",
      );
    const now = new Date();
    // Données du fournisseur : toujours effacées.
    await tx.delete(schema.supplierOffers).where(inArray(schema.supplierOffers.supplierId, ids)); // + historique des prix (cascade)
    await tx
      .delete(schema.catalogPriceChanges)
      .where(
        and(
          eq(schema.catalogPriceChanges.organizationId, ctx.organizationId),
          inArray(schema.catalogPriceChanges.supplierId, ids),
        ),
      );
    await tx.delete(schema.supplierCustomerRefs).where(inArray(schema.supplierCustomerRefs.supplierId, ids));
    await tx.delete(schema.orderTemplates).where(inArray(schema.orderTemplates.supplierId, ids));
    await tx
      .delete(schema.supplierLogos)
      .where(
        and(eq(schema.supplierLogos.organizationId, ctx.organizationId), inArray(schema.supplierLogos.supplierId, ids)),
      );
    await tx
      .update(schema.purchaseItems)
      // Sa référence part avec lui : sans fournisseur sur la fiche, elle s'écrivait sur le bon du suivant (CMD-339).
      .set({ defaultSupplierId: null, supplierRef: null })
      .where(
        and(
          eq(schema.purchaseItems.organizationId, ctx.organizationId),
          inArray(schema.purchaseItems.defaultSupplierId, ids),
        ),
      );
    const keep = p.lines.filter((l) => l.mode === "keep-name");
    const erase = p.lines.filter((l) => l.mode === "delete").map((l) => l.id);
    if (erase.length)
      await tx
        .delete(schema.suppliers)
        .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), inArray(schema.suppliers.id, erase)));
    if (keep.length) {
      const names = new Set(
        (
          await tx
            .select({ n: sql<string>`lower(${schema.suppliers.name})` })
            .from(schema.suppliers)
            .where(eq(schema.suppliers.organizationId, ctx.organizationId))
        ).map((r) => r.n),
      );
      for (const l of keep) {
        const name = deletedName(l.name, now, (n) => names.has(n.toLowerCase()));
        names.add(name.toLowerCase());
        // Seuls le nom, le SIRET et l'adresse restent : ils identifient le fournisseur sur ses pièces passées.
        await tx
          .update(schema.suppliers)
          .set({
            name,
            deletedAt: now,
            archivedAt: sql`coalesce(${schema.suppliers.archivedAt}, ${now})`,
            contactName: null,
            email: null,
            orderEmail: null,
            phone: null,
            customerRef: null,
            family: null,
            orderNote: null,
            notes: null,
            platformSupplierId: null,
            minOrderHt: null,
            orderCutoff: null,
            leadTimeDays: null,
            deliveryDays: [],
            deliveryFeeMode: "none",
            deliveryFeeFixed: null,
            deliveryFeePercent: null,
            deliveryFeeTiers: null,
            paymentTermsDays: null,
          })
          .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), eq(schema.suppliers.id, l.id)));
      }
    }
    for (const l of p.lines)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "supplier.delete",
        entityType: "supplier",
        entityId: l.id,
        ip: opts.ip ?? undefined,
        before: {
          name: l.name,
          prices: l.prices,
          priceHistory: l.priceHistory,
          customerRefs: l.customerRefs,
          templates: l.templates,
          logo: l.hasLogo,
          planning: l.hasPlanning,
        },
        after: { mode: l.mode, historyKept: l.history },
      });
    return { deleted: erase.length, keptAsName: keep.length, totals: p.totals };
  });
}
