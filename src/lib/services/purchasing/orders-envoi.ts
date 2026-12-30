import { packName } from "@/lib/purchasing/count-units";
import { unitCount } from "@/lib/format/quantite";
import { aLieu } from "@/lib/format/lieu";
import { lineQuantityText, supplierComment } from "@/lib/purchasing/order-note";
import { orderPdfFileName } from "@/lib/purchasing/order-pdf-link";
import { parisDate } from "@/lib/team/clock";
import { PRICE_TO_CONFIRM, noPriceKnown, unpricedInTotal } from "@/lib/purchasing/unpriced-note";
import { orderVat } from "@/lib/purchasing/product-vat";
import { customerRefFor } from "@/lib/services/purchasing/supplier-customer-refs";
import { and, eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, D } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { teamMailConfig, mailLimitReached, enqueueMailId, mailQuotaLeft } from "@/lib/services/core/mail";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { type OrderPdfData, renderOrderPdf } from "@/lib/purchasing/order-pdf";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { OrderError, lockOrder } from "@/lib/services/purchasing/orders-commun";
import { orderCustomerRef } from "@/lib/services/purchasing/orders";

/** Texte du bon pour un e-mail prérempli (mailto) : l'utilisateur l'envoie depuis sa messagerie. */
export function orderEmailText(
  o: NonNullable<Awaited<ReturnType<typeof getOrder>>>,
  orgName: string,
): { subject: string; body: string } {
  const lines = o.lines.map(
    (l) => `- ${l.name}${l.supplierRef ? ` (réf. ${l.supplierRef})` : ""} : ${lineQuantityText(l.line, l.unit)}`,
  );
  const comment = supplierComment(o.order.comment);
  const prices = o.lines.map((l) => l.line.unitPriceHt);
  const without = unpricedInTotal(prices);
  const date = o.order.expectedDate.split("-").reverse().join("/");
  return {
    subject: `Commande ${o.order.number ?? ""} — ${orgName} — livraison le ${date}`.replace(/\s+/g, " "),
    body: [
      `Bonjour,`,
      ``,
      `Merci de bien vouloir nous livrer le ${date} ${aLieu(o.establishmentName)} :`,
      ``,
      ...lines,
      ``,
      o.customerRef ? `Notre numéro client : ${o.customerRef}` : "",
      comment ? `Commentaire : ${comment}` : "",
      noPriceKnown(prices)
        ? `Montant : ${PRICE_TO_CONFIRM}.`
        : `Montant estimé : ${Money.of(o.order.totalHt).toFixed().replace(".", ",")} € HT${without ? ` (${without})` : ""}.`,
      ``,
      `Cordialement,`,
    ]
      .filter((x, i, a) => x !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}

export type OrderEmailResult =
  | { emailed: true; to: string; attached?: boolean }
  | { emailed: false; reason: "sans_adresse" | "sans_boite" | "adresse_invalide" | "limite_envoi" | "erreur" };

/**
 * Envoie le bon validé au fournisseur (v0.196) : e-mail mis en file par la boîte d'envoi de l'organisation, à l'adresse de la
 * fiche fournisseur. Appelée seulement quand la personne valide la commande en demandant l'envoi. Sans adresse ou sans boîte
 * active : rien ne part, la page propose l'e-mail prérempli. La commande reste « envoyée » (en attente de réception).
 */
export async function emailOrderToSupplier(
  ctx: AccessContext,
  id: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<OrderEmailResult> {
  assertPermission(ctx, "purchases.manage");
  const data = await getOrder(ctx, id, dbx);
  if (!data) throw new OrderError("Bon de commande introuvable.", { code: "introuvable" });
  if (!["sent", "confirmed"].includes(data.order.status) || !data.order.number)
    throw new OrderError("Validez la commande avant de l'envoyer au fournisseur.");
  // Boîte « commandes » du fournisseur (une à cinq adresses), à défaut l'e-mail de sa fiche (v0.216).
  const to = orderMailboxes(data.supplier);
  if (!to.length) return { emailed: false, reason: "sans_adresse" };
  const cfg = await teamMailConfig(ctx.organizationId, dbx);
  // Boîte ALTAIR de secours au bout de sa limite (AC-02) : le dire, plutôt que « pas de boîte » ou « adresse invalide ».
  if (!cfg)
    return {
      emailed: false,
      reason: (await mailLimitReached(ctx.organizationId, dbx)) ? "limite_envoi" : "sans_boite",
    };
  const mail = orderEmailText(data, orgName);
  const signed = `${mail.body}\n${cfg.senderName || data.establishmentName}\n\nLe bon de commande est joint en PDF.`;
  // Bon de commande PDF joint (v0.216) ; s'il ne peut être produit, l'e-mail part quand même avec le détail dans le texte.
  const pdf = await orderPdfBytes(ctx, data, orgName, dbx).catch((e) => {
    console.error("[commande] PDF", e);
    return null;
  });
  return dbx.transaction(async (tx) => {
    // Annulée ou repoussée par un collègue pendant la préparation du PDF : l'ancien bon ne part pas (C12-380).
    await lockOrder(tx, ctx, id, ["sent", "confirmed"]);
    const [now] = await tx
      .select({ expectedDate: schema.purchaseOrders.expectedDate })
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
    if (now?.expectedDate !== data.order.expectedDate)
      throw new OrderError("La date de livraison vient d'être modifiée : rechargez la page, puis renvoyez le bon.");
    const [att] = pdf
      ? await tx
          .insert(schema.emailAttachments)
          .values({
            organizationId: ctx.organizationId,
            fileName: orderPdfFileName({
              number: data.order.number,
              supplier: data.supplier.name,
              orderedOn: parisDate(data.order.orderedAt ?? data.order.createdAt),
            }),
            content: Buffer.from(pdf),
            size: pdf.length,
          })
          .returning({ id: schema.emailAttachments.id })
      : [];
    const sent: string[] = [],
      outboxIds: string[] = [];
    for (const addr of to) {
      const outboxId = await enqueueMailId(
        tx,
        ctx.organizationId,
        {
          kind: "commande_fournisseur",
          to: addr,
          subject: mail.subject,
          text: att ? signed : `${mail.body}\n${cfg.senderName || data.establishmentName}`,
          attachmentId: att?.id ?? null,
        },
        cfg,
      );
      if (outboxId) {
        sent.push(addr);
        outboxIds.push(outboxId);
      }
    }
    if (!sent.length)
      return {
        emailed: false as const,
        reason: (await mailQuotaLeft(ctx.organizationId, cfg, tx))
          ? ("adresse_invalide" as const)
          : ("limite_envoi" as const),
      };
    const joined = sent.join(", ").slice(0, 300);
    // Identifiants en file gardés sur la commande (AC-02) : son état réel (parti, échec) se lit ensuite dans la file d'envoi.
    await tx
      .update(schema.purchaseOrders)
      .set({ emailedTo: joined, emailedAt: new Date(), emailOutboxIds: outboxIds, updatedAt: new Date() })
      .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.email",
      entityType: "purchase_order",
      entityId: id,
      after: { to: sent, number: data.order.number, pdf: !!att },
    });
    return { emailed: true as const, to: joined, attached: !!att };
  });
}

/** « Société Alpha SAS » : la forme juridique n'est ajoutée que si le nom ne la porte pas déjà (« Alpha SAS SAS », audit 24/12). */
export function legalTitle(name: string | null | undefined, form: string | null | undefined): string {
  const n = name?.trim() ?? "",
    f = form?.trim() ?? "";
  const words = (v: string) =>
    ` ${v
      .toLowerCase()
      .replace(/\./g, "")
      .replace(/[^a-z0-9à-ÿ]+/g, " ")
      .trim()} `;
  return !n || !f || words(n).includes(words(f)) ? n || "" : `${n} ${f}`;
}

type LoadedOrder = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

/** Contenu du bon PDF d'une commande validée : l'établissement est l'adresse de livraison, montants du bon tels qu'enregistrés. */
async function orderPdfBytes(ctx: AccessContext, data: LoadedOrder, orgName: string, dbx: DB): Promise<Uint8Array> {
  const [est] = await dbx
    .select({
      name: schema.establishments.name,
      addressLine: schema.establishments.addressLine,
      postalCode: schema.establishments.postalCode,
      city: schema.establishments.city,
      legalName: schema.companies.legalName,
      legalForm: schema.companies.legalForm,
      siren: schema.companies.siren,
      vatNumber: schema.companies.vatNumber,
      hr: schema.companies.hrSettings,
    })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(
        eq(schema.establishments.id, data.order.establishmentId),
        eq(schema.establishments.organizationId, ctx.organizationId),
      ),
    );
  const s = data.supplier,
    o = data.order;
  const fee = new D(o.totalHt).minus(o.linesHt);
  const present = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x && !!x.trim());
  const estAddress = present([est?.addressLine, [est?.postalCode, est?.city].filter(Boolean).join(" ")]);
  const orderMail = (s.orderEmail || s.email || "")
    .split(/[,;\s]+/)
    .filter(Boolean)
    .join(", ");
  const pdf: OrderPdfData = {
    number: o.number ?? "Brouillon",
    orderedOn: parisDate(o.orderedAt ?? o.createdAt),
    deliveryOn: o.expectedDate,
    supplier: {
      name: s.name,
      lines: present([s.addressLine, [s.postalCode, s.city].filter(Boolean).join(" "), orderMail, s.phone]),
    },
    delivery: { name: est?.name ?? data.establishmentName, lines: present([...estAddress, orgName]) },
    // Facturé à : la société de l'établissement (raison sociale, siège déclaré sinon adresse de l'établissement, SIREN, TVA).
    billing: {
      name: legalTitle(est?.legalName, est?.legalForm) || orgName,
      lines: present([
        ...(est?.hr?.registeredAddress ? [est.hr.registeredAddress] : estAddress),
        est?.siren ? `SIREN ${est.siren}` : null,
        est?.vatNumber ? `TVA ${est.vatNumber}` : null,
      ]),
    },
    // Numéro client de l'établissement qui commande (v0.296) ; absent = « À communiquer », jamais celui d'un autre établissement.
    // Bon déjà envoyé : le numéro figé à l'envoi (audit Achats du 20/12/2026, NC-01), pour se réimprimer à l'identique.
    customerRef:
      orderCustomerRef(o, await customerRefFor(dbx, ctx.organizationId, o.establishmentId, s.id)) ?? "À communiquer",
    lines: data.lines.map((l) => {
      const packs = l.line.packs && l.line.packSize && new D(l.line.packs).gt(0);
      return {
        name: l.name,
        ref: l.supplierRef,
        quantity: packs ? l.line.packs! : l.line.quantity,
        packaging: packs ? `${packName(l.line.packLabel) ?? "Colis"} de ${unitCount(l.line.packSize!, l.unit)}` : null,
        billedQuantity: l.line.quantity,
        billedUnit: l.unit,
        unitPriceHt: l.line.unitPriceHt,
        lineHt: l.line.lineHt,
      };
    }),
    linesHt: o.linesHt,
    deliveryFeeHt: fee.gt(0) ? fee.toFixed(2) : null,
    totalHt: o.totalHt,
    comment: supplierComment(o.comment),
    issuer: orgName,
    vat: (() => {
      const v = orderVat(
        data.lines.map((l) => ({ lineHt: l.line.lineHt, vatRate: l.vatRate })),
        data.order.deliveryFeeHt,
      );
      return { missing: v.missing, rates: v.rates.map((r) => ({ label: r.label, vat: r.vat.toFixed() })) };
    })(),
  };
  return renderOrderPdf(pdf);
}

/** Bon de commande en PDF à télécharger depuis la commande (v0.216). */
export async function orderPdf(
  ctx: AccessContext,
  id: string,
  orgName: string,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; bytes: Uint8Array } | null> {
  assertPermission(ctx, "purchases.view");
  const data = await getOrder(ctx, id, dbx);
  if (!data) return null;
  const bytes = await orderPdfBytes(ctx, data, orgName, dbx);
  // Nom demandé par le porteur (14/12/2026) : numéro du bon + fournisseur + date de commande (jour de Paris).
  return {
    fileName: orderPdfFileName({
      number: data.order.number,
      supplier: data.supplier.name,
      orderedOn: parisDate(data.order.orderedAt ?? data.order.createdAt),
    }),
    bytes,
  };
}
