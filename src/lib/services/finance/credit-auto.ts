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
import {
  enqueueMail,
  mailLimitReached,
  mailQuotaLeft,
  teamMailConfig,
  type MailConfig,
} from "@/lib/services/core/mail";
import { creditMailboxes } from "@/lib/purchasing/order-mailboxes";
import {
  CreditRequestError,
  AUTO_CREDIT_COMMENT,
  creditLineAmount,
} from "@/lib/services/finance/credit-requests-commun";
import { MAX_CREDIT_PHOTOS, addCreditPhoto } from "@/lib/services/finance/credit-requests-photos";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { creditRequestEmailText, getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { printableDossier } from "@/lib/services/administratif/administratif-dossier";
import { logged } from "@/lib/fallback";
import { connu } from "@/lib/format/dictionnaire";
import { Money, formatEUR } from "@/lib/finance";

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

interface NotePage {
  bytes: Uint8Array;
  mime: string;
}
const NOTE_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
/** Au-delà, une boîte e-mail refuse la pièce jointe (25 Mo chez Gmail, une fois encodée). */
const MAX_NOTE_PDF = 15 * 1024 * 1024;

/** Dernier bon de livraison lu d'une commande : toutes ses pages, dans l'ordre où elles ont été photographiées. */
async function deliveryNotePages(organizationId: string, orderId: string, dbx: DB): Promise<NotePage[]> {
  const S = schema.deliveryNoteScans;
  const mine = and(eq(S.organizationId, organizationId), eq(S.orderId, orderId));
  const [last] = await dbx
    .select({ id: S.id, extracted: S.extracted })
    .from(S)
    .where(mine)
    .orderBy(desc(S.createdAt))
    .limit(1);
  if (!last) return [];
  const ids = [...(last.extracted?.pages ?? []), last.id];
  const rows = await dbx
    .select({ id: S.id, content: S.content, mime: S.mime })
    .from(S)
    .where(and(mine, inArray(S.id, ids)));
  return ids.flatMap((id) => {
    const p = rows.find((x) => x.id === id);
    return p?.content ? [{ bytes: new Uint8Array(p.content), mime: p.mime }] : [];
  });
}

/**
 * Bon de livraison à joindre à l'e-mail : la photo telle quelle, ou un seul PDF quand il a plusieurs pages. Avant, seule la
 * dernière page partait et la preuve de l'écart pouvait manquer. PDF impossible ou trop lourd : la dernière page, et on le dit.
 */
async function deliveryNoteAttachment(pages: readonly NotePage[], name: string) {
  const last = pages.at(-1);
  const ext = last ? connu(NOTE_EXT, last.mime) && NOTE_EXT[last.mime] : null;
  if (!last || !ext) return null;
  const alone = { ...last, fileName: `${name}.${ext}` };
  if (pages.length === 1) return { ...alone, mention: "Le bon de livraison est joint." };
  async function* entries() {
    for (const [i, p] of pages.entries()) yield { name: `page-${i + 1}.${NOTE_EXT[p.mime] ?? "jpg"}`, bytes: p.bytes };
  }
  const pdf = await printableDossier(entries(), name).catch(logged("credit-auto.bon-de-livraison", null));
  return pdf && pdf.length <= MAX_NOTE_PDF
    ? {
        bytes: pdf,
        mime: "application/pdf",
        fileName: `${name}.pdf`,
        mention: `Le bon de livraison est joint (${pages.length} pages).`,
      }
    : { ...alone, mention: "La dernière page du bon de livraison est jointe ; les autres sont à votre disposition." };
}

/**
 * Crée la demande d'avoir d'une réception avec écart. Rien si la réception est conforme, ou si une demande non annulée
 * existe déjà pour cette commande (jamais deux demandes pour le même écart). Renvoie la demande créée, ou null.
 */
export async function autoCreditFromReception(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const s = await suggestionsFromOrder(ctx, orderId, dbx);
  if (!s) return null;
  // Manquant livré plus tard (reliquat créé à la réception) : déjà écarté des propositions.
  // Produit offert ou commandé sans prix : rien à réclamer, et cette ligne à 0 € faisait refuser toute la demande (C19-147).
  const lines = s.suggestions.filter((x) => !creditLineAmount(x.quantity, x.unitPriceHt).isZero());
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
        .orderBy(schema.purchaseOrderLines.position)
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
  // Bon de plus de pages que de photos permises : les premières pages, l'e-mail les porte toutes.
  const photos = (await deliveryNotePages(ctx.organizationId, o.id, dbx)).filter((p) => p.mime.startsWith("image/"));
  for (const p of photos.slice(0, MAX_CREDIT_PHOTOS))
    await addCreditPhoto(ctx, req.id, p.bytes, dbx).catch(logged("credit-auto", null));
  return req;
}

export type CreditEmailResult =
  | { emailed: true; to: string }
  | { emailed: false; reason: "sans_adresse" | "sans_boite" | "adresse_invalide" | "limite_envoi" };

/** Boîte ALTAIR de secours au bout de sa limite : le dire (C16-194), au lieu de « aucune boîte » ou « adresse invalide ». */
const noBox = async (organizationId: string, dbx: DB) =>
  (await mailLimitReached(organizationId, dbx)) ? ("limite_envoi" as const) : ("sans_boite" as const);
const notQueued = async (organizationId: string, cfg: MailConfig, dbx: Parameters<typeof mailQuotaLeft>[2]) =>
  (await mailQuotaLeft(organizationId, cfg, dbx)) ? ("adresse_invalide" as const) : ("limite_envoi" as const);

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
  const to = creditMailboxes(r.supplier);
  if (!to.length) return { emailed: false, reason: "sans_adresse" };
  const cfg = await teamMailConfig(ctx.organizationId, dbx); // AC-06 : boîte ALTAIR en secours, comme les commandes
  if (!cfg) return { emailed: false, reason: await noBox(ctx.organizationId, dbx) };
  const mail = creditRequestEmailText(r, orgName);
  const note = r.order
    ? await deliveryNoteAttachment(
        await deliveryNotePages(ctx.organizationId, r.order.id, dbx),
        `bon-de-livraison-${r.order.number ?? r.req.number}`,
      )
    : null;
  const text = `${mail.body}\n${cfg.senderName || r.establishmentName}${note ? `\n\n${note.mention}` : ""}`;
  return dbx.transaction(async (tx) => {
    const [att] = note
      ? await tx
          .insert(schema.emailAttachments)
          .values({
            organizationId: ctx.organizationId,
            fileName: note.fileName,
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
    if (!sent.length) return { emailed: false as const, reason: await notQueued(ctx.organizationId, cfg, tx) };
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

/** Deux relances de la même demande en moins d'un quart d'heure ne sont jamais voulues. */
const RELANCE_DEJA_PARTIE_MS = 15 * 60_000;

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
  const to = creditMailboxes(r.supplier);
  if (!to.length) return { emailed: false, reason: "sans_adresse" };
  // Bouton touché de nouveau parce que la réponse s'était perdue en route : la relance est partie, une seule suffit (C12-396).
  if (r.req.lastRemindedAt && Date.now() - r.req.lastRemindedAt.getTime() < RELANCE_DEJA_PARTIE_MS)
    return { emailed: true, to: to.join(", ") };
  const cfg = await teamMailConfig(ctx.organizationId, dbx); // AC-06 : boîte ALTAIR en secours, comme les commandes
  if (!cfg) return { emailed: false, reason: await noBox(ctx.organizationId, dbx) };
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
    if (!sent.length) return { emailed: false as const, reason: await notQueued(ctx.organizationId, cfg, tx) };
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
