import { rangerParNom } from "@/lib/format/ordre";
/**
 * Demandes de prix à plusieurs fournisseurs (v0.165, FIN-PURCH-RFQ).
 * 1. ALTAIR propose seul les produits à commander (stock cible − stock − en cours) et les fournisseurs qui les vendent
 *    (fournisseur habituel, factures, offres), avec leur note ;
 * 2. chaque fournisseur reçoit un lien personnel (e-mail par la boîte d'envoi de l'organisation si elle est active, sinon
 *    e-mail prérempli à envoyer soi-même) et répond en ligne, ligne par ligne ; une réponse reçue par téléphone se saisit ;
 * 3. le comparatif, frais de livraison compris, conseille le moins cher (par ligne ou un seul fournisseur) ;
 * 4. l'attribution crée les bons de commande en brouillon et met à jour les offres fournisseurs (comparatif, prix de commande).
 * Aucun envoi sans action de l'utilisateur. Droits : voir = purchases.view ; préparer, envoyer, attribuer = purchases.manage.
 * Filtrage organization_id, établissement vérifié, audit de chaque écriture. Les liens ne sont gardés que sous forme d'empreinte.
 */
import { ordreNom } from "@/lib/db/contient";
import { and, eq, isNull, asc, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { D, packsFor } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isDuplicate } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  isoDate,
  amount,
  PriceRequestError,
  R,
  L,
  RS,
  type SupplierLink,
  loadRequest,
  issueLinks,
  isUuid,
} from "@/lib/services/purchasing/price-requests-commun";

export const priceRequestSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  title: z
    .string()
    .trim()
    .max(120, "Titre trop long")
    .optional()
    .transform((v) => v || null),
  replyBy: isoDate,
  neededBy: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || isCalendarDay(v),
      "Date de livraison incomplète : choisissez le jour, le mois et l'année.",
    ),
  note: z
    .string()
    .trim()
    .max(1000, "Message trop long")
    .optional()
    .nullable()
    .transform((v) => v || null),
  lines: z.array(z.object({ itemId: z.string().uuid("Produit invalide"), amount })).max(200, "200 produits au maximum"),
  supplierIds: z.array(z.string().uuid("Fournisseur invalide")).max(20, "20 fournisseurs au maximum"),
});
export type PriceRequestInput = z.input<typeof priceRequestSchema>;

/* ───────── Préparation automatique ───────── */

/**
 * Produits et fournisseurs proposés pour une demande : chaque produit actif avec sa quantité recommandée (stock cible −
 * stock − commandes en cours, en colis) et les fournisseurs qui le vendent (fournisseur habituel, factures, offres actives).
 */
export async function priceRequestCatalog(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
    .orderBy(asc(schema.purchaseItems.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  const levels = hasPermission(ctx, "stock.view") ? await stockLevels(ctx, establishmentId, {}, dbx) : [];
  const levelOf = new Map(levels.map((r) => [r.item.id, r]));
  const O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  const open = await dbx
    .select({ itemId: OL.itemId, quantity: OL.quantity })
    .from(OL)
    .innerJoin(O, eq(O.id, OL.orderId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(O.establishmentId, establishmentId),
        inArray(O.status, ["sent", "confirmed"]),
      ),
    );
  const incoming = new Map<string, D>();
  for (const r of open) incoming.set(r.itemId, (incoming.get(r.itemId) ?? new D(0)).plus(r.quantity));
  const IL = schema.purchaseInvoiceLines,
    I = schema.purchaseInvoices;
  const [bought, offers, suppliers] = await Promise.all([
    dbx
      .selectDistinct({ itemId: IL.itemId, supplierId: I.supplierId })
      .from(IL)
      .innerJoin(I, eq(I.id, IL.invoiceId))
      .where(
        and(
          eq(I.organizationId, ctx.organizationId),
          isNull(I.cancelledAt),
          sql`${IL.itemId} IS NOT NULL`,
          sql`${I.supplierId} IS NOT NULL`,
        ),
      ),
    dbx
      .selectDistinct({ itemId: schema.supplierOffers.itemId, supplierId: schema.supplierOffers.supplierId })
      .from(schema.supplierOffers)
      .where(
        and(eq(schema.supplierOffers.organizationId, ctx.organizationId), isNull(schema.supplierOffers.archivedAt)),
      ),
    dbx
      .select({ id: schema.suppliers.id, name: schema.suppliers.name, email: schema.suppliers.email })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt)))
      .orderBy(asc(ordreNom(schema.suppliers.name))),
  ]);
  const sellers = new Map<string, Set<string>>();
  const add = (itemId: string | null, supplierId: string | null) => {
    if (itemId && supplierId) (sellers.get(itemId) ?? sellers.set(itemId, new Set()).get(itemId)!).add(supplierId);
  };
  for (const b of bought) add(b.itemId, b.supplierId);
  for (const o of offers) add(o.itemId, o.supplierId);
  for (const i of items) add(i.id, i.defaultSupplierId);
  const out = items.map((i) => {
    const lv = levelOf.get(i.id);
    const packSize = i.packSize ? new D(i.packSize) : null;
    const need =
      lv && lv.levelQuantity !== null && lv.targetStock
        ? D.max(lv.targetStock.minus(lv.levelQuantity).minus(incoming.get(i.id) ?? 0), 0)
        : null;
    return {
      itemId: i.id,
      name: i.name,
      unit: i.unit,
      family: i.family,
      packLabel: i.packLabel,
      packSize: i.packSize,
      stock: lv?.quantity ?? null,
      suggested: need && need.gt(0) ? packsFor(need, packSize).toString() : null,
      supplierIds: [...(sellers.get(i.id) ?? [])],
    };
  });
  const suggestedIds = new Set(out.filter((i) => i.suggested).flatMap((i) => i.supplierIds));
  return {
    items: out,
    suppliers: suppliers.map((s) => ({
      ...s,
      items: out.filter((i) => i.supplierIds.includes(s.id)).length,
      suggested: suggestedIds.has(s.id),
    })),
  };
}

export async function createPriceRequest(
  ctx: AccessContext,
  input: PriceRequestInput,
  today: string,
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "purchases.manage");
  const v = priceRequestSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const lines = v.lines.filter((l) => new D(l.amount).gt(0));
  if (!lines.length) throw new PriceRequestError("Choisissez au moins un produit avec une quantité.");
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length)
    throw new PriceRequestError("Un produit apparaît deux fois.");
  const supplierIds = [...new Set(v.supplierIds)];
  if (!supplierIds.length) throw new PriceRequestError("Choisissez au moins un fournisseur à consulter.");
  if (v.replyBy < today) throw new PriceRequestError("La date limite de réponse est passée.");
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(
          schema.purchaseItems.id,
          lines.map((l) => l.itemId),
        ),
        isNull(schema.purchaseItems.archivedAt),
      ),
    );
  if (items.length !== lines.length) throw new PriceRequestError("Produit introuvable.", { code: "introuvable" });
  const sups = await dbx
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.organizationId, ctx.organizationId),
        inArray(schema.suppliers.id, supplierIds),
        isNull(schema.suppliers.archivedAt),
      ),
    );
  if (sups.length !== supplierIds.length)
    throw new PriceRequestError("Fournisseur introuvable.", { code: "introuvable" });
  const byId = new Map(items.map((i) => [i.id, i]));
  const year = today.slice(0, 4);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await dbx.transaction(async (tx) => {
        const [{ max }] = (await tx
          .select({ max: sql<number>`coalesce(max(substring(${R.number} from 9)::int), 0)` })
          .from(R)
          .where(and(eq(R.organizationId, ctx.organizationId), sql`${R.number} like ${`DP-${year}-%`}`))) as [
          { max: number },
        ];
        const number = `DP-${year}-${String(max + 1 + attempt).padStart(4, "0")}`;
        const title = v.title ?? `Demande de prix ${number} (${lines.length} produit${lines.length > 1 ? "s" : ""})`;
        const [r] = await tx
          .insert(R)
          .values({
            organizationId: ctx.organizationId,
            establishmentId: v.establishmentId,
            number,
            title,
            replyBy: v.replyBy,
            neededBy: v.neededBy,
            note: v.note,
            createdBy: ctx.userId,
          })
          .returning({ id: R.id });
        await tx.insert(L).values(
          lines.map((l, i) => {
            const it = byId.get(l.itemId)!;
            return {
              organizationId: ctx.organizationId,
              requestId: r!.id,
              position: i + 1,
              itemId: it.id,
              label: it.name,
              unit: it.unit,
              amount: new D(l.amount).toFixed(4),
              packSize: it.packSize,
              packLabel: it.packSize ? (it.packLabel ?? "colis") : null,
            };
          }),
        );
        await tx
          .insert(RS)
          .values(
            supplierIds.map((supplierId) => ({ organizationId: ctx.organizationId, requestId: r!.id, supplierId })),
          );
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "price_request.create",
          entityType: "price_request",
          entityId: r!.id,
          after: { number, lines: lines.length, suppliers: supplierIds.length },
        });
        return r!.id;
      });
    } catch (e) {
      if (!isDuplicate(e, "price_requests_number_uq")) throw e;
    }
  }
  throw new PriceRequestError("Numérotation impossible, réessayez.");
}

/** Envoi : la demande passe à « Envoyée » ; un lien par fournisseur, e-mail par la boîte d'envoi si active et demandé. */
export async function sendPriceRequest(
  ctx: AccessContext,
  id: string,
  appUrl: string,
  opts: { email: boolean },
  dbx: DB = defaultDb,
): Promise<SupplierLink[]> {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "brouillon")
    throw new PriceRequestError("Cette demande est déjà envoyée : créez un nouveau lien pour un fournisseur.");
  return dbx.transaction(async (tx) => {
    const done = await tx
      .update(R)
      .set({ status: "envoyee", sentAt: new Date(), updatedAt: new Date() })
      .where(and(eq(R.id, id), eq(R.status, "brouillon")))
      .returning({ id: R.id });
    if (!done.length) throw new PriceRequestError("Cette demande vient de changer : rechargez la page.");
    const rows = await tx.select({ id: RS.id, supplierId: RS.supplierId }).from(RS).where(eq(RS.requestId, id));
    const links = await issueLinks(tx, ctx, r, rows, appUrl, opts.email);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.send",
      entityType: "price_request",
      entityId: id,
      after: { suppliers: rows.length, emailed: links.filter((l) => l.emailed).length },
    });
    return links;
  });
}

/** Nouveau lien pour un fournisseur (lien perdu, relance) ; e-mail en file si demandé et possible. */
export async function supplierLink(
  ctx: AccessContext,
  id: string,
  supplierId: string,
  appUrl: string,
  opts: { email: boolean },
  dbx: DB = defaultDb,
): Promise<SupplierLink> {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "envoyee") throw new PriceRequestError("Cette demande n'attend plus de réponse.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: RS.id, supplierId: RS.supplierId })
      .from(RS)
      .where(
        and(
          eq(RS.requestId, id),
          eq(RS.supplierId, isUuid(supplierId) ? supplierId : "00000000-0000-0000-0000-000000000000"),
        ),
      );
    if (!row) throw new PriceRequestError("Fournisseur non consulté pour cette demande.");
    const [link] = await issueLinks(tx, ctx, r, [row], appUrl, opts.email);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.link",
      entityType: "price_request",
      entityId: id,
      after: { supplierId, emailed: link!.emailed },
    });
    return link!;
  });
}

/** Ajoute un fournisseur à consulter (demande en brouillon ou envoyée). */
export async function addPriceRequestSupplier(ctx: AccessContext, id: string, supplierId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "brouillon" && r.status !== "envoyee") throw new PriceRequestError("Cette demande est close.");
  const [s] = isUuid(supplierId)
    ? await dbx
        .select({ id: schema.suppliers.id })
        .from(schema.suppliers)
        .where(
          and(
            eq(schema.suppliers.id, supplierId),
            eq(schema.suppliers.organizationId, ctx.organizationId),
            isNull(schema.suppliers.archivedAt),
          ),
        )
    : [];
  if (!s) throw new PriceRequestError("Fournisseur introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    // Attribuée ou annulée entre-temps : plus personne n'y est ajouté (C12-387).
    const [locked] = await tx.select({ status: R.status }).from(R).where(eq(R.id, r.id)).for("update");
    if (locked?.status !== "brouillon" && locked?.status !== "envoyee")
      throw new PriceRequestError("Cette demande est close.");
    const ins = await tx
      .insert(RS)
      .values({ organizationId: ctx.organizationId, requestId: id, supplierId })
      .onConflictDoNothing()
      .returning({ id: RS.id });
    if (!ins.length) throw new PriceRequestError("Ce fournisseur est déjà consulté.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.add_supplier",
      entityType: "price_request",
      entityId: id,
      after: { supplierId },
    });
  });
}
