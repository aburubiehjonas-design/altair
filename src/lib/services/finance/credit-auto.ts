/**
 * Demande d'avoir automatique (v0.250, demande du porteur 07/12/2026 : « crée automatiquement l'avoir et envoi automatique ») :
 * à la validation d'une réception qui garde un écart avec la commande (produit manquant, prix livré au-dessus du prix
 * commandé), ALTAIR crée la demande d'avoir avec ces lignes et y joint la photo du bon de livraison. L'envoi au fournisseur
 * part de la boîte d'envoi du restaurant, avec la photo du BL en pièce jointe.
 *
 * Les montants viennent de `suggestionsFromOrder` (règles FIN-PURCH-007 déjà en place : jamais deux fois le même écart).
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail, teamMailConfig } from "@/lib/services/core/mail";
import { orderMailboxes } from "@/lib/services/purchasing/purchases";
import {
  CreditRequestError,
  addCreditPhoto,
  createCreditRequest,
  creditLineAmount,
  creditRequestEmailText,
  getCreditRequest,
  suggestionsFromOrder,
} from "@/lib/services/finance/credit-requests";
import { logged } from "@/lib/fallback";
import { Money, formatEUR } from "@/lib/finance";

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
export const AUTO_CREDIT_COMMENT = "Créée automatiquement à la réception : écarts entre la livraison et la commande.";

/** Dernier bon de livraison lu d'une commande (contenu et type), ou null. */
async function latestDeliveryNote(organizationId: string, orderId: string, dbx: DB) {
  const S = schema.deliveryNoteScans;
  const [s] = await dbx
    .select({ content: S.content, mime: S.mime })
    .from(S)
    .where(and(eq(S.organizationId, organizationId), eq(S.orderId, orderId)))
    .orderBy(desc(S.createdAt))
    .limit(1);
  return s?.content ? { bytes: new Uint8Array(s.content), mime: s.mime } : null;
}

/**
 * Crée la demande d'avoir d'une réception avec écart. Rien si la réception est conforme, ou si une demande non annulée
 * existe déjà pour cette commande (jamais deux demandes pour le même écart). Renvoie la demande créée, ou null.
 */
export async function autoCreditFromReception(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const s = await suggestionsFromOrder(ctx, orderId, dbx);
  if (!s) return null;
  // Manquant livré plus tard (reliquat créé à la réception) : pas d'avoir pour ce manquant.
  const [backorder] = await dbx
    .select({ id: schema.purchaseOrders.id })
    .from(schema.purchaseOrders)
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        eq(schema.purchaseOrders.backorderOfId, orderId),
      ),
    )
    .limit(1);
  // Produit offert ou commandé sans prix : rien à réclamer, et cette ligne à 0 € faisait refuser toute la demande (C19-147).
  const lines = s.suggestions.filter(
    (x) => !(backorder && x.reason === "manquant") && !creditLineAmount(x.quantity, x.unitPriceHt).isZero(),
  );
  if (!lines.length) return null;
  const C = schema.creditRequests;
  const [existing] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.purchaseOrderId, orderId), ne(C.status, "cancelled")))
    .limit(1);
  if (existing) return null;
  const o = s.order;
  // v0.257 : le commentaire saisi sur le produit pendant la réception accompagne sa ligne d'avoir.
  const notes = new Map(
    (
      await dbx
        .select({ itemId: schema.purchaseOrderLines.itemId, note: schema.purchaseOrderLines.receptionNote })
        .from(schema.purchaseOrderLines)
        .where(eq(schema.purchaseOrderLines.orderId, orderId))
    )
      .filter((r) => r.note)
      .map((r) => [r.itemId, r.note!]),
  );
  const req = await createCreditRequest(
    ctx,
    {
      establishmentId: o.establishmentId,
      supplierId: o.supplierId,
      requestDate: (o.receivedDate ?? parisToday()) > parisToday() ? parisToday() : (o.receivedDate ?? parisToday()),
      purchaseOrderId: o.id,
      comment: AUTO_CREDIT_COMMENT,
      removeFromStock: false,
      lines: lines.map((x) => ({
        itemId: x.itemId,
        label: x.label,
        unit: x.unit,
        category: x.category,
        reason: x.reason,
        quantity: x.quantity,
        unitPriceHt: x.unitPriceHt,
        note: [x.note, x.itemId ? notes.get(x.itemId) : null].filter(Boolean).join(" · ").slice(0, 300) || null,
        expectedUnitPriceHt: x.expectedUnitPriceHt ?? null,
        deliveredUnitPriceHt: x.deliveredUnitPriceHt ?? null,
      })),
    },
    dbx,
  );
  // Photo du bon de livraison jointe comme preuve (photo seulement ; un BL en PDF part en pièce jointe de l'e-mail).
  const note = await latestDeliveryNote(ctx.organizationId, o.id, dbx);
  if (note?.mime.startsWith("image/"))
    await addCreditPhoto(ctx, req.id, note.bytes, dbx).catch(logged("credit-auto", null));
  return req;
}

export type CreditEmailResult =
  { emailed: true; to: string } | { emailed: false; reason: "sans_adresse" | "sans_boite" | "adresse_invalide" };

/**
 * Envoie la demande d'avoir au fournisseur depuis la boîte d'envoi du restaurant (adresse de la fiche, sinon boîte
 * « commandes »), avec la photo ou le PDF du bon de livraison joint ; la demande passe « Envoyée ». Sans adresse ou sans
 * boîte active : rien ne part, la page garde l'e-mail prérempli.
 */
export async function emailCreditRequest(
  ctx: AccessContext,
  id: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<CreditEmailResult> {
  assertPermission(ctx, "purchases.manage");
  const r = await getCreditRequest(ctx, id, dbx);
  if (!r) throw new CreditRequestError("Demande d'avoir introuvable.", { code: "introuvable" });
  if (r.req.status !== "open") throw new CreditRequestError("Cette demande a déjà été envoyée ou soldée.");
  const to = orderMailboxes({ orderEmail: r.supplier.email ? null : r.supplier.orderEmail, email: r.supplier.email });
  if (!to.length) return { emailed: false, reason: "sans_adresse" };
  const cfg = await teamMailConfig(ctx.organizationId, dbx); // AC-06 : boîte ALTAIR en secours, comme les commandes
  if (!cfg) return { emailed: false, reason: "sans_boite" };
  const mail = creditRequestEmailText(r, orgName);
  const note = r.order ? await latestDeliveryNote(ctx.organizationId, r.order.id, dbx) : null;
  const ext = note
    ? ((
        { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" } as Record<
          string,
          string
        >
      )[note.mime] ?? null)
    : null;
  const text = `${mail.body}\n${cfg.senderName || r.establishmentName}${note && ext ? "\n\nLe bon de livraison est joint." : ""}`;
  return dbx.transaction(async (tx) => {
    const [att] =
      note && ext
        ? await tx
            .insert(schema.emailAttachments)
            .values({
              organizationId: ctx.organizationId,
              fileName: `bon-de-livraison-${r.order?.number ?? r.req.number}.${ext}`,
              mime: note.mime,
              content: Buffer.from(note.bytes),
              size: note.bytes.length,
            })
            .returning({ id: schema.emailAttachments.id })
        : [];
    const sent: string[] = [];
    for (const addr of to)
      if (
        await enqueueMail(
          tx,
          ctx.organizationId,
          { kind: "demande_avoir", to: addr, subject: mail.subject, text, attachmentId: att?.id ?? null },
          cfg,
        )
      )
        sent.push(addr);
    if (!sent.length) return { emailed: false as const, reason: "adresse_invalide" as const };
    const done = await tx
      .update(schema.creditRequests)
      .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(schema.creditRequests.id, id),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          eq(schema.creditRequests.status, "open"),
        ),
      )
      .returning({ id: schema.creditRequests.id });
    if (!done.length) throw new CreditRequestError("La demande d'avoir vient d'être modifiée : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.email",
      entityType: "credit_request",
      entityId: id,
      before: { status: "open" },
      after: { status: "sent", to: sent, deliveryNote: !!att },
    });
    return { emailed: true as const, to: sent.join(", ") };
  });
}

/**
 * Relance du fournisseur en un geste (lot Achats 3, page « Contrôle des commandes ») : demande envoyée restée sans
 * réponse, renvoyée depuis la boîte d'envoi du restaurant avec « Relance » en objet ; le délai de 7 jours repart de la
 * relance. Une demande encore « à envoyer » part pour la première fois (`emailCreditRequest`). Rien ne part sans clic.
 */
export async function remindCreditRequest(
  ctx: AccessContext,
  id: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<CreditEmailResult> {
  assertPermission(ctx, "purchases.manage");
  const r = await getCreditRequest(ctx, id, dbx);
  if (!r) throw new CreditRequestError("Demande d'avoir introuvable.", { code: "introuvable" });
  if (r.req.status === "open") return emailCreditRequest(ctx, id, orgName, dbx);
  if (r.req.status !== "sent" && r.req.status !== "partial")
    throw new CreditRequestError("Cette demande est déjà soldée ou annulée.");
  const to = orderMailboxes({ orderEmail: r.supplier.email ? null : r.supplier.orderEmail, email: r.supplier.email });
  if (!to.length) return { emailed: false, reason: "sans_adresse" };
  const cfg = await teamMailConfig(ctx.organizationId, dbx); // AC-06 : boîte ALTAIR en secours, comme les commandes
  if (!cfg) return { emailed: false, reason: "sans_boite" };
  const mail = creditRequestEmailText(r, orgName);
  // Date de la demande elle-même : la deuxième relance citait la date de la première (C19-044).
  const since = (r.req.sentAt ?? r.req.createdAt).toLocaleDateString("fr-FR", {
    timeZone: "Europe/Paris",
  });
  // Avoir partiel reçu (audit Achats du 20/12/2026, AV-03) : la relance réclame le reste, avec les avoirs déjà reçus.
  const got = r.receipts.filter((x) => !x.cancelledAt);
  const opening =
    r.req.status === "partial"
      ? `Merci pour ${got.length > 1 ? "les avoirs" : "l'avoir"} ${got.map((x) => `n° ${x.number}`).join(", ")} (${formatEUR(Money.sum(got.map((x) => x.amountHt)))} HT). Sauf erreur, il reste ${formatEUR(r.remainingHt)} HT à régulariser sur notre demande d'avoir ${r.req.number} du ${since}. Merci de nous faire parvenir l'avoir complémentaire.`
      : `Sauf erreur, nous n'avons pas encore reçu de réponse à notre demande d'avoir ${r.req.number} du ${since}. Merci de nous faire parvenir l'avoir.`;
  const text = `Bonjour,\n\n${opening}\n\n${mail.body.replace(/^Bonjour,\n\n/, "")}\n${cfg.senderName || r.establishmentName}`;
  return dbx.transaction(async (tx) => {
    const sent: string[] = [];
    for (const addr of to)
      if (
        await enqueueMail(
          tx,
          ctx.organizationId,
          { kind: "demande_avoir", to: addr, subject: `Relance : ${mail.subject}`, text },
          cfg,
        )
      )
        sent.push(addr);
    if (!sent.length) return { emailed: false as const, reason: "adresse_invalide" as const };
    const done = await tx
      .update(schema.creditRequests)
      .set({ lastRemindedAt: new Date(), reminderCount: r.req.reminderCount + 1, updatedAt: new Date() })
      .where(
        and(
          eq(schema.creditRequests.id, id),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          inArray(schema.creditRequests.status, ["sent", "partial"]),
          eq(schema.creditRequests.reminderCount, r.req.reminderCount), // double clic : une seule relance part
        ),
      )
      .returning({ id: schema.creditRequests.id });
    if (!done.length) throw new CreditRequestError("La demande d'avoir vient d'être modifiée : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.remind",
      entityType: "credit_request",
      entityId: id,
      before: { reminderCount: r.req.reminderCount },
      after: { reminderCount: r.req.reminderCount + 1, to: sent },
    });
    return { emailed: true as const, to: sent.join(", ") };
  });
}
