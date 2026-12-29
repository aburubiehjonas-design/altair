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
import { typedNumber } from "@/lib/format/nombre-saisi";
import { pluriel } from "@/lib/format/pluriel";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { moduleOuvert } from "@/lib/services/core/access";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  Money,
  compareRfq,
  deliveryFee,
  offerUnitPrice,
  packsFor,
  stockQuantity,
  type DeliveryFeeMode,
  type RfqComparison,
} from "@/lib/finance";
import { convertQuantity } from "@/lib/finance/stock";
import { priceRequestMail } from "@/lib/mail/messages";
import { writeAudit } from "@/lib/services/core/audit";
import { hashToken, sousLimite } from "@/lib/services/core/auth";
import { notify } from "@/lib/services/core/feedback";
import { enqueueMail, teamMailConfig } from "@/lib/services/core/mail";
import { offerPricesForSuppliers, pickOffer } from "@/lib/services/purchasing/supplier-offers-lecture";
import {
  recordOfferPriceUnchecked,
  syncCatalogFromOfferUnchecked,
} from "@/lib/services/purchasing/supplier-offers-prix";
import { amountInCurrentPack, orderPack } from "@/lib/purchasing/pack-count";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError, isDuplicate } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class PriceRequestError extends DomainError {}

const R = schema.priceRequests,
  L = schema.priceRequestLines,
  RS = schema.priceRequestSuppliers,
  RO = schema.priceRequestOffers;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const amount = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine((v) => /^\d{1,9}(\.\d{1,4})?$/.test(v), "Quantité illisible (ex. 2,5).");
/** Prix proposé : vide = ne peut pas fournir. */
const price = z
  .string()
  .trim()
  .transform((v) => typedNumber(v))
  .refine(
    (v) => v === "" || /^\d{1,9}(\.\d{1,6})?$/.test(v),
    "Prix invalide (ex. 12,50 ; vide si vous ne pouvez pas fournir)",
  )
  // « 0 » veut dire « je n'en ai pas » : pris pour un prix, il gagnait le comparatif et passait au catalogue (C03-239).
  .refine(
    (v) => !/^0+(\.0+)?$/.test(v),
    "Un prix à 0 € n'est pas accepté : laissez vide si vous ne pouvez pas fournir.",
  );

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
    .orderBy(asc(ordreNom(schema.purchaseItems.name)));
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

/* ───────── Création, envoi, réponses ───────── */

async function loadRequest(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new PriceRequestError("Demande de prix introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)));
  if (!r) throw new PriceRequestError("Demande de prix introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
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

export interface SupplierLink {
  supplierId: string;
  name: string;
  email: string | null;
  link: string;
  emailed: boolean;
  mailto: string | null;
}

/** Nouveau lien personnel pour chaque fournisseur indiqué (l'ancien cesse de fonctionner), e-mail en file si demandé. */
async function issueLinks(
  tx: Tx,
  ctx: AccessContext,
  r: typeof R.$inferSelect,
  rows: { id: string; supplierId: string }[],
  appUrl: string,
  email: boolean,
): Promise<SupplierLink[]> {
  const sups = await tx
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      email: schema.suppliers.email,
      orderEmail: schema.suppliers.orderEmail,
    })
    .from(schema.suppliers)
    .where(
      inArray(
        schema.suppliers.id,
        rows.map((x) => x.supplierId),
      ),
    );
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const [n] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(L)
    .where(eq(L.requestId, r.id));
  const cfg = email ? await teamMailConfig(ctx.organizationId, tx) : null; // AC-06 : boîte ALTAIR en secours
  const out: SupplierLink[] = [];
  for (const row of rows) {
    const found = sups.find((x) => x.id === row.supplierId)!;
    // Contact de la fiche, à défaut la première boîte « commandes » : sinon le fournisseur passait pour « sans e-mail ».
    const s = { ...found, email: found.email || orderMailboxes(found)[0] || null };
    const token = randomBytes(32).toString("base64url");
    const link = `${appUrl}/demande-de-prix#jeton=${token}`;
    const mail = priceRequestMail({
      supplier: s.name,
      number: r.number,
      lines: n?.n ?? 0,
      replyBy: r.replyBy,
      neededBy: r.neededBy,
      organization: est?.name ?? "",
      link,
      note: r.note,
      sender: cfg?.senderName ?? est?.name ?? "",
    });
    const emailed =
      !!(cfg && s.email) &&
      (await enqueueMail(
        tx,
        ctx.organizationId,
        { kind: "demande_prix", to: s.email!, subject: mail.subject, text: mail.text },
        cfg,
      ));
    await tx
      .update(RS)
      .set({ tokenHash: hashToken(token), emailed: sql`${RS.emailed} OR ${emailed}` })
      .where(eq(RS.id, row.id));
    out.push({
      supplierId: s.id,
      name: s.name,
      email: s.email,
      link,
      emailed,
      mailto: s.email
        ? `mailto:${s.email}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.text)}`
        : null,
    });
  }
  return out;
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

const answerSchema = z.object({
  name: z.string().trim().min(2, "Indiquez votre nom").max(120),
  note: z
    .string()
    .trim()
    .max(1000, "Message trop long")
    .optional()
    .transform((v) => v || null),
  prices: z.record(z.string(), price),
});

async function saveOffers(tx: Tx, organizationId: string, rs: typeof RS.$inferSelect, prices: Record<string, string>) {
  const lines = await tx.select({ id: L.id }).from(L).where(eq(L.requestId, rs.requestId));
  const known = new Set(lines.map((l) => l.id));
  if (Object.keys(prices).some((k) => !known.has(k))) throw new PriceRequestError("Ligne inconnue.");
  const values = lines.map((l) => ({
    organizationId,
    requestSupplierId: rs.id,
    lineId: l.id,
    unitPriceHt: prices[l.id] ? new D(prices[l.id]!).toFixed(6) : null,
  }));
  if (values.every((x) => x.unitPriceHt === null) && !Object.keys(prices).length)
    throw new PriceRequestError("Indiquez au moins un prix.");
  await tx
    .insert(RO)
    .values(values)
    .onConflictDoUpdate({
      target: [RO.requestSupplierId, RO.lineId],
      set: { unitPriceHt: sql`excluded.unit_price_ht`, updatedAt: new Date() },
    });
  return values.filter((x) => x.unitPriceHt !== null).length;
}

async function byToken(token: string, dbx: DB | Tx) {
  if (!token || token.length > 256) throw new PriceRequestError("Lien invalide.");
  const [rs] = await dbx
    .select()
    .from(RS)
    .where(eq(RS.tokenHash, hashToken(token)))
    .limit(1);
  const [r] = rs
    ? await dbx
        .select()
        .from(R)
        // Achats masqué : personne ne lirait la réponse du fournisseur (C14-277).
        .where(and(eq(R.id, rs.requestId), moduleOuvert(R.organizationId, "achats")))
    : [];
  if (!rs || !r) throw new PriceRequestError("Ce lien n'est plus valable.");
  return { rs, r };
}

/** Vue du fournisseur (lien personnel) : produits, quantités, sa réponse déjà donnée. Aucune donnée d'un autre fournisseur. */
export async function publicPriceRequest(token: string, dbx: DB = defaultDb) {
  const { rs, r } = await byToken(token, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name, city: schema.establishments.city })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const [sup] = await dbx
    .select({ name: schema.suppliers.name })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.id, rs.supplierId));
  const lines = await dbx.select().from(L).where(eq(L.requestId, r.id)).orderBy(asc(L.position));
  const offers = await dbx
    .select({ lineId: RO.lineId, unitPriceHt: RO.unitPriceHt })
    .from(RO)
    .where(eq(RO.requestSupplierId, rs.id));
  const mine = new Map(offers.map((o) => [o.lineId, o.unitPriceHt]));
  return {
    restaurant: est?.name ?? "",
    city: est?.city ?? null,
    supplier: sup?.name ?? "",
    number: r.number,
    title: r.title,
    replyBy: r.replyBy,
    neededBy: r.neededBy,
    note: r.note,
    open: r.status === "envoyee",
    answeredAt: rs.answeredAt?.toISOString() ?? null,
    answeredName: rs.answeredName,
    lines: lines.map((l) => ({
      id: l.id,
      label: l.label,
      unit: l.unit,
      amount: l.amount,
      packSize: l.packSize,
      packLabel: l.packLabel,
      quantity: stockQuantity(l).toString(),
      unitPriceHt: mine.get(l.id) ?? null,
    })),
  };
}

/** Envois au plus par lien et par 24 heures : chaque réponse s'inscrit au journal du restaurant, qui ne s'efface pas. */
export const ANSWERS_PER_DAY = 20;
/** Une réponse corrigée dans la foulée ne prévient pas les acheteurs une seconde fois : le comparatif est déjà à jour. */
const NOTICE_GAP_MS = 15 * 60_000;

/** Réponse en ligne du fournisseur ; modifiable tant que la demande est ouverte. Prévient les acheteurs. */
export async function answerPriceRequest(token: string, input: z.input<typeof answerSchema>, dbx: DB = defaultDb) {
  const v = answerSchema.parse(input);
  const { rs: link } = await byToken(token, dbx);
  // Compté par lien et non par connexion : c'est le lien, transmissible, qui ouvre l'écriture.
  return sousLimite(
    {
      ip: `demande-de-prix:${link.id}`,
      kind: "prix_reponse",
      minutes: 1440,
      max: ANSWERS_PER_DAY,
      refus: () =>
        new PriceRequestError("Votre réponse a été modifiée trop de fois aujourd'hui : appelez le restaurant."),
    },
    dbx,
    () => saveAnswer(token, v, dbx),
  );
}

function saveAnswer(token: string, v: z.output<typeof answerSchema>, dbx: DB) {
  return dbx.transaction(async (tx) => {
    const { rs, r } = await byToken(token, tx);
    const [locked] = await tx.select({ status: R.status }).from(R).where(eq(R.id, r.id)).for("update");
    if (locked?.status !== "envoyee")
      throw new PriceRequestError("Cette demande de prix est close : merci, le restaurant a déjà choisi.");
    const priced = await saveOffers(tx, r.organizationId, rs, v.prices);
    await tx
      .update(RS)
      .set({ answeredAt: new Date(), answeredVia: "en_ligne", answeredName: v.name, answerNote: v.note })
      .where(eq(RS.id, rs.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId: null,
      action: "price_request.answer",
      entityType: "price_request",
      entityId: r.id,
      after: { supplierId: rs.supplierId, priced, name: v.name },
    });
    if (rs.answeredAt && Date.now() - rs.answeredAt.getTime() < NOTICE_GAP_MS)
      return { organizationId: r.organizationId, priced };
    const [sup] = await tx
      .select({ name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(eq(schema.suppliers.id, rs.supplierId));
    try {
      const to = (await membersWithAccess(tx, r.organizationId, r.establishmentId))
        .filter((m) => m.access && hasPermission(m.subject, "purchases.manage"))
        .map((m) => m.id);
      await notify(tx, r.organizationId, to, {
        kind: "demande_prix_reponse",
        establishmentId: r.establishmentId,
        title: `${sup?.name ?? "Un fournisseur"} a répondu à la demande de prix ${r.number}`,
        body: `${pluriel(priced, "prix proposé")}. Le comparatif est à jour.`,
        href: `/achats/demandes-de-prix/${r.id}`,
      });
    } catch (e) {
      console.error("[demande de prix] notification", e);
    }
    return { organizationId: r.organizationId, priced };
  });
}

/** Réponse reçue par téléphone ou par e-mail, saisie par l'acheteur. */
export async function recordPriceAnswer(
  ctx: AccessContext,
  id: string,
  supplierId: string,
  prices: Record<string, string>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "envoyee" && r.status !== "brouillon") throw new PriceRequestError("Cette demande est close.");
  const parsed = z.record(z.string(), price).parse(prices);
  await dbx.transaction(async (tx) => {
    const [rs] = await tx
      .select()
      .from(RS)
      .where(
        and(
          eq(RS.requestId, id),
          eq(RS.supplierId, isUuid(supplierId) ? supplierId : "00000000-0000-0000-0000-000000000000"),
        ),
      );
    if (!rs) throw new PriceRequestError("Fournisseur non consulté pour cette demande.");
    const priced = await saveOffers(tx, ctx.organizationId, rs, parsed);
    await tx
      .update(RS)
      .set({ answeredAt: new Date(), answeredVia: "saisie", answeredName: null })
      .where(eq(RS.id, rs.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.record",
      entityType: "price_request",
      entityId: id,
      after: { supplierId, priced },
    });
  });
}

export async function cancelPriceRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "brouillon" && r.status !== "envoyee") throw new PriceRequestError("Cette demande est déjà close.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(R)
      .set({ status: "annulee", updatedAt: new Date() })
      .where(and(eq(R.id, id), inArray(R.status, ["brouillon", "envoyee"])))
      .returning({ id: R.id });
    if (!done) throw new PriceRequestError("Cette demande est déjà close.");
    await tx.update(RS).set({ tokenHash: null }).where(eq(RS.requestId, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.cancel",
      entityType: "price_request",
      entityId: id,
      before: { status: r.status },
    });
  });
}

/* ───────── Lecture et comparatif ───────── */

export async function listPriceRequests(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  for (const e of establishmentIds) await requireEstablishment(ctx, e, dbx);
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      r: R,
      establishmentName: schema.establishments.name,
      suppliers: sql<number>`(select count(*)::int from ${RS} where ${RS.requestId} = ${R.id})`,
      answered: sql<number>`(select count(*)::int from ${RS} where ${RS.requestId} = ${R.id} and ${RS.answeredAt} is not null)`,
      lines: sql<number>`(select count(*)::int from ${L} where ${L.requestId} = ${R.id})`,
    })
    .from(R)
    .innerJoin(schema.establishments, eq(schema.establishments.id, R.establishmentId))
    .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.establishmentId, establishmentIds)))
    .orderBy(desc(R.createdAt))
    .limit(200);
  return rows;
}

export async function getPriceRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const r = await loadRequest(ctx, id, dbx);
  const [lines, sups, offers, orders, [est]] = await Promise.all([
    dbx.select().from(L).where(eq(L.requestId, id)).orderBy(asc(L.position)),
    dbx
      .select({ rs: RS, supplier: schema.suppliers })
      .from(RS)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, RS.supplierId))
      .where(eq(RS.requestId, id))
      .orderBy(asc(ordreNom(schema.suppliers.name))),
    dbx.select().from(RO).innerJoin(RS, eq(RS.id, RO.requestSupplierId)).where(eq(RS.requestId, id)),
    dbx
      .select({
        id: schema.purchaseOrders.id,
        supplierId: schema.purchaseOrders.supplierId,
        status: schema.purchaseOrders.status,
        totalHt: schema.purchaseOrders.totalHt,
        number: schema.purchaseOrders.number,
      })
      .from(schema.purchaseOrders)
      .where(
        and(eq(schema.purchaseOrders.organizationId, ctx.organizationId), eq(schema.purchaseOrders.priceRequestId, id)),
      )
      .orderBy(asc(schema.purchaseOrders.createdAt), asc(schema.purchaseOrders.id)),
    dbx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, r.establishmentId)),
  ]);
  const priceOf = new Map<string, Map<string, string | null>>();
  for (const o of offers)
    (
      priceOf.get(o.price_request_suppliers.supplierId) ??
      priceOf.set(o.price_request_suppliers.supplierId, new Map()).get(o.price_request_suppliers.supplierId)!
    ).set(
      o.price_request_offers.lineId,
      // Réponse à 0 € enregistrée avant ce refus : « ne fournit pas », jamais une offre gratuite.
      new D(o.price_request_offers.unitPriceHt ?? 0).gt(0) ? o.price_request_offers.unitPriceHt : null,
    );
  const awarded = new Map(
    offers
      .filter((o) => o.price_request_offers.awarded)
      .map((o) => [o.price_request_offers.lineId, o.price_request_suppliers.supplierId]),
  );
  const comparison: RfqComparison = compareRfq(
    lines.map((l) => ({ id: l.id, amount: l.amount, packSize: l.packSize })),
    sups.map(({ rs, supplier: s }) => ({
      id: rs.supplierId,
      answered: !!rs.answeredAt,
      prices: priceOf.get(rs.supplierId) ?? new Map(),
      fee: {
        mode: s.deliveryFeeMode as DeliveryFeeMode,
        fixed: s.deliveryFeeFixed,
        percent: s.deliveryFeePercent,
        tiers: s.deliveryFeeTiers,
      },
    })),
  );
  return {
    request: r,
    establishmentName: est?.name ?? "",
    lines,
    suppliers: sups,
    prices: priceOf,
    comparison,
    orders,
    awarded,
  };
}

/* ───────── Attribution : bons de commande en brouillon ───────── */

const awardSchema = z.object({
  plan: z.enum(["par_ligne", "un_fournisseur", "manuel"]),
  expectedDate: isoDate,
  choice: z.record(z.string(), z.string()).optional(),
});

/**
 * Crée un bon de commande en brouillon par fournisseur retenu (quantités et prix de la réponse, frais de livraison de sa
 * règle), relié à la demande, et met à jour l'offre de chaque fournisseur ayant répondu (prix par unité de stock,
 * source « demande de prix ») : le comparatif des achats et le prix prérempli des commandes en profitent.
 */
export async function awardPriceRequest(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof awardSchema>,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const v = awardSchema.parse(input);
  const data = await getPriceRequest(ctx, id, dbx);
  if (data.request.status !== "envoyee") throw new PriceRequestError("Seule une demande envoyée peut être attribuée.");
  let choice: Map<string, string>;
  if (v.plan === "manuel") choice = new Map(Object.entries(v.choice ?? {}).filter(([, s]) => s));
  else {
    const p = v.plan === "par_ligne" ? data.comparison.perLine : data.comparison.single;
    if (!p)
      throw new PriceRequestError(
        v.plan === "par_ligne" ? "Aucun prix reçu pour l'instant." : "Aucun fournisseur ne propose toutes les lignes.",
      );
    choice = p.choice;
  }
  if (!choice.size) throw new PriceRequestError("Choisissez au moins une ligne à commander.");
  const lineById = new Map(data.lines.map((l) => [l.id, l]));
  for (const [lineId, supplierId] of choice) {
    const p = data.prices.get(supplierId)?.get(lineId);
    if (!lineById.has(lineId) || p === undefined || p === null)
      throw new PriceRequestError("Ligne attribuée à un fournisseur qui n'a pas donné de prix.");
  }
  const bySupplier = new Map<string, string[]>();
  for (const [lineId, supplierId] of choice)
    (bySupplier.get(supplierId) ?? bySupplier.set(supplierId, []).get(supplierId)!).push(lineId);
  const supById = new Map(data.suppliers.map((s) => [s.rs.supplierId, s.supplier]));
  const items = await dbx
    .select()
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(
          schema.purchaseItems.id,
          data.lines.map((l) => l.itemId),
        ),
      ),
    );
  const itemById = new Map(items.map((i) => [i.id, i]));
  const offerPacks = await offerPricesForSuppliers(ctx, [...bySupplier.keys()], items, dbx);

  return dbx.transaction(async (tx) => {
    const [locked] = await tx.select({ status: R.status }).from(R).where(eq(R.id, id)).for("update");
    if (locked?.status !== "envoyee")
      throw new PriceRequestError("Cette demande vient de changer : rechargez la page.");
    const created: string[] = [];
    for (const [supplierId, lineIds] of bySupplier) {
      const s = supById.get(supplierId)!;
      const orderLines = lineIds.map((lineId, i) => {
        const l = lineById.get(lineId)!;
        const it = itemById.get(l.itemId);
        // Quantité demandée, en unité de stock (colis demandés × contenu du colis ce jour-là), puis colis de CE fournisseur
        // (sa mercuriale, sinon la fiche) : 18 bouteilles chez qui livre par 12 font 2 colis, soit 24.
        const pack = it ? orderPack(it, offerPacks.get(supplierId)?.get(it.id)) : { size: null, label: null };
        const packSize = pack.size ? new D(pack.size) : null;
        const packs = amountInCurrentPack({ packs: null, packSize: null, quantity: stockQuantity(l) }, packSize);
        const quantity = packSize ? packs.times(packSize) : packs;
        const unitPrice = new D(data.prices.get(supplierId)!.get(lineId)!);
        return {
          organizationId: ctx.organizationId,
          position: i + 1,
          itemId: l.itemId,
          packs: packSize ? packs.toFixed(4) : null,
          packSize: packSize?.toFixed(4) ?? null,
          packLabel: packSize ? (pack.label ?? "Colis") : null,
          quantity: quantity.toFixed(4),
          unitPriceHt: unitPrice.toFixed(6),
          lineHt: Money.of(quantity.times(unitPrice)).round().toFixed(),
        };
      });
      const linesHt = Money.sum(orderLines.map((l) => Money.of(l.lineHt)));
      const fee = deliveryFee(
        {
          mode: s.deliveryFeeMode as DeliveryFeeMode,
          fixed: s.deliveryFeeFixed,
          percent: s.deliveryFeePercent,
          tiers: s.deliveryFeeTiers,
        },
        linesHt,
      );
      const [o] = await tx
        .insert(schema.purchaseOrders)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: data.request.establishmentId,
          supplierId,
          expectedDate: v.expectedDate,
          comment: `Suite à la demande de prix ${data.request.number}.`,
          linesHt: linesHt.toFixed(),
          deliveryFeeHt: fee.toFixed(),
          totalHt: linesHt.add(fee).toFixed(),
          priceRequestId: id,
          createdBy: ctx.userId,
        })
        .returning({ id: schema.purchaseOrders.id });
      await tx.insert(schema.purchaseOrderLines).values(orderLines.map((l) => ({ ...l, orderId: o!.id })));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "purchase_order.create",
        entityType: "purchase_order",
        entityId: o!.id,
        after: { priceRequest: data.request.number, lines: orderLines.length, totalHt: linesHt.add(fee).toFixed() },
      });
      const rsId = data.suppliers.find((x) => x.rs.supplierId === supplierId)!.rs.id;
      await tx
        .update(RO)
        .set({ awarded: true })
        .where(and(eq(RO.requestSupplierId, rsId), inArray(RO.lineId, lineIds)));
      created.push(o!.id);
    }
    const offersUpdated = await updateSupplierOffers(tx, ctx, data, itemById, today);
    await tx.update(R).set({ status: "attribuee", awardedAt: new Date(), updatedAt: new Date() }).where(eq(R.id, id));
    await tx.update(RS).set({ tokenHash: null }).where(eq(RS.requestId, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.award",
      entityType: "price_request",
      entityId: id,
      after: { plan: v.plan, orders: created.length, offersUpdated },
    });
    return { orders: created, offersUpdated };
  });
}

/**
 * Prix proposés reportés sur l'offre que les commandes utilisent (référence de la fiche, sinon la plus récente), en gardant son
 * conditionnement ; créée s'il n'y en a pas. Le prix catalogue suit si c'est le fournisseur habituel (C03-029 : une deuxième offre
 * sans référence était créée, et la commande suivante repartait à l'ancien prix).
 */
async function updateSupplierOffers(
  tx: Tx,
  ctx: AccessContext,
  data: Awaited<ReturnType<typeof getPriceRequest>>,
  itemById: Map<string, typeof schema.purchaseItems.$inferSelect>,
  today: string,
) {
  const SO = schema.supplierOffers;
  let n = 0;
  for (const [supplierId, prices] of data.prices) {
    for (const l of data.lines) {
      const p = prices.get(l.id);
      const it = itemById.get(l.itemId);
      if (p === undefined || p === null || !it || !(PURCHASE_UNITS as readonly string[]).includes(it.unit)) continue;
      const mine = await tx
        .select()
        .from(SO)
        .where(
          and(
            eq(SO.organizationId, ctx.organizationId),
            eq(SO.itemId, it.id),
            eq(SO.supplierId, supplierId),
            isNull(SO.archivedAt),
          ),
        );
      const visible = mine.filter((o) => !o.hiddenAt);
      const cur = pickOffer(visible.length ? visible : mine, it.supplierRef);
      const unit = cur && offerUnitPrice(cur, it.unit);
      if (cur && unit?.eq(new D(p).toDecimalPlaces(6, D.ROUND_HALF_UP))) continue;
      // Contenu de l'offre gardé (prix du colis = prix unitaire × contenu) ; contenu non convertible : prix pour une unité.
      const price =
        cur && unit
          ? {
              priceHt: new D(p).times(convertQuantity(cur.contentQuantity, cur.contentUnit, it.unit)).toFixed(6),
              contentQuantity: cur.contentQuantity,
              contentUnit: cur.contentUnit,
            }
          : { priceHt: new D(p).toFixed(6), contentQuantity: "1", contentUnit: it.unit };
      const [offer] = cur
        ? await tx
            .update(SO)
            .set({ ...price, priceDate: today, source: "demande_prix", updatedBy: ctx.userId, updatedAt: new Date() })
            .where(eq(SO.id, cur.id))
            .returning()
        : await tx
            .insert(SO)
            .values({
              ...price,
              organizationId: ctx.organizationId,
              itemId: it.id,
              supplierId,
              label: `Demande de prix ${data.request.number}`,
              priceDate: today,
              source: "demande_prix",
              createdBy: ctx.userId,
            })
            .returning();
      await recordOfferPriceUnchecked(tx, ctx, offer!, "demande_prix", cur);
      await syncCatalogFromOfferUnchecked(tx, ctx, offer!);
      n++;
    }
  }
  return n;
}
