/**
 * Avoirs reçus du fournisseur pour une demande d'avoir (audit Achats du 20/12/2026, AV-01 à AV-04).
 *
 * Avant : seul l'administration ALTAIR pouvait saisir l'avoir reçu (page Factures, masquée aux restaurants), et un seul avoir
 * soldait la demande en « Avoir reçu » quel que soit son montant. Un avoir de 10 € pour 30 € réclamés passait pour réglé.
 *
 * Maintenant :
 * - le restaurant note l'avoir reçu sur la demande (numéro, date, montant HT), sans créer de pièce comptable : Pennylane
 *   reste la comptabilité officielle, ALTAIR suit seulement l'argent récupéré ;
 * - plusieurs avoirs peuvent s'ajouter ; la demande n'est soldée que lorsqu'ils couvrent tout le montant demandé
 *   (`settleCredit`), sinon elle reste « Avoir partiel reçu » avec le reste à récupérer ;
 * - le reste ne peut être abandonné que par un responsable, avec un motif (`waiveCreditRemainder`) ;
 * - un même numéro d'avoir déjà noté pour ce fournisseur est signalé (doublon possible), jamais compté deux fois sur une
 *   même demande (index unique) ;
 * - un avoir noté par erreur est annulé avec un motif, jamais effacé.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, labelSimilarity, normalizeLabel } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { creditNoteKey, settleCredit, type Settlement } from "@/lib/purchasing/credit-settlement";
import { DomainError } from "@/lib/errors";
import { motifSaisi } from "@/lib/format/motif";
import { isCalendarDay } from "@/lib/format/date-heure";

export class CreditReceiptError extends DomainError {}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const R = () => schema.creditRequestReceipts;
const C = () => schema.creditRequests;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

/** Statuts où un avoir peut encore arriver (demande ni refusée, ni annulée, ni soldée). */
export const RECEIVABLE_STATUSES = ["open", "sent", "partial"] as const;

export const creditReceiptSchema = z.object({
  creditNoteNumber: z
    .string()
    .trim()
    .min(1, "Numéro de l'avoir obligatoire")
    .max(60, "Numéro de l'avoir : 60 caractères au plus"),
  creditNoteDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de l'avoir incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date de l'avoir incomplète : choisissez le jour, le mois et l'année.")
    .refine((d) => d <= parisToday(), "La date de l'avoir ne peut pas être dans le futur"),
  amountHt: z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine((v) => /^\d{1,13}(\.\d{1,2})?$/.test(v), "Montant HT invalide (au centime)")
    .refine((v) => !/^\d/.test(v) || new D(v).gt(0), "Le montant doit être supérieur à 0"),
  note: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type CreditReceiptInput = z.input<typeof creditReceiptSchema>;

/**
 * Recalcule le solde d'une demande à partir de ses avoirs reçus non annulés et l'enregistre (statut, montant obtenu, date de
 * solde). Sans contrôle de droits : appelé dans la transaction qui ajoute ou annule un avoir. Ne touche jamais une demande
 * refusée ou annulée.
 */
export async function refreshCreditSettlementUnchecked(
  tx: Tx | DB,
  organizationId: string,
  requestId: string,
  userId: string,
): Promise<Settlement | null> {
  await tx.execute(sql`SELECT id FROM credit_requests WHERE id = ${requestId} FOR UPDATE`);
  const [r] = await tx
    .select()
    .from(C())
    .where(and(eq(C().id, requestId), eq(C().organizationId, organizationId)));
  if (!r || r.status === "refused" || r.status === "cancelled") return null;
  const rows = await tx
    .select({ amountHt: R().amountHt })
    .from(R())
    .where(and(eq(R().organizationId, organizationId), eq(R().requestId, requestId), isNull(R().cancelledAt)));
  // Le reste a été abandonné pour le montant reçu ce jour-là : un avoir retiré depuis, la décision ne vaut plus et ce qui
  // manque se réclame de nouveau, sinon la demande restait soldée avec cet argent en moins (CMD-316).
  const receivedHt = Money.sum(rows.map((x) => Money.of(x.amountHt)));
  const waived = !!r.remainderWaivedAt && receivedHt.compare(Money.of(r.creditedHt ?? "0")) >= 0;
  const s = settleCredit({
    requestedHt: Money.of(r.totalHt),
    receivedHt: [receivedHt],
    sent: !!r.sentAt,
    settledByDecision: waived,
  });
  const closed = s.status === "accepted";
  await tx
    .update(C())
    .set({
      status: s.status,
      creditedHt: s.receivedHt.isZero() ? null : s.receivedHt.toFixed(),
      closedAt: closed ? (r.closedAt ?? new Date()) : null,
      closedBy: closed ? (r.closedBy ?? userId) : null,
      ...(!waived || s.receivedHt.isZero() ? { remainderWaivedAt: null, closeReason: null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(C().id, requestId));
  if (s.status !== r.status)
    await writeAudit(tx, {
      organizationId,
      userId,
      action: "credit_request.settlement",
      entityType: "credit_request",
      entityId: requestId,
      before: { status: r.status, creditedHt: r.creditedHt },
      after: { status: s.status, creditedHt: s.receivedHt.toFixed(), remainingHt: s.remainingHt.toFixed() },
    });
  return s;
}

async function loadRequest(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new CreditReceiptError("Demande d'avoir introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(C())
    .where(and(eq(C().id, id), eq(C().organizationId, ctx.organizationId)));
  if (!r) throw new CreditReceiptError("Demande d'avoir introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}

/** Le restaurant note un avoir reçu du fournisseur sur sa demande. Renvoie le nouveau solde. */
export async function recordCreditReceipt(
  ctx: AccessContext,
  requestId: string,
  input: CreditReceiptInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const data = creditReceiptSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const r = await loadRequest(ctx, requestId, tx);
    await tx.execute(sql`SELECT id FROM credit_requests WHERE id = ${r.id} FOR UPDATE`);
    const [cur] = await tx.select({ status: C().status }).from(C()).where(eq(C().id, r.id));
    if (!cur || !(RECEIVABLE_STATUSES as readonly string[]).includes(cur.status))
      throw new CreditReceiptError("Cette demande est déjà soldée, refusée ou annulée : aucun avoir à ajouter.");
    if (data.creditNoteDate < r.requestDate)
      throw new CreditReceiptError("L'avoir ne peut pas dater d'avant la demande.");
    const same = await tx
      .select({ id: R().id, number: R().creditNoteNumber })
      .from(R())
      .where(and(eq(R().requestId, r.id), isNull(R().cancelledAt)));
    if (same.some((x) => creditNoteKey(x.number) === creditNoteKey(data.creditNoteNumber)))
      throw new CreditReceiptError(`L'avoir n° ${data.creditNoteNumber} est déjà noté sur cette demande.`);
    const [row] = await tx
      .insert(R())
      .values({
        organizationId: ctx.organizationId,
        requestId: r.id,
        supplierId: r.supplierId,
        creditNoteNumber: data.creditNoteNumber,
        creditNoteDate: data.creditNoteDate,
        amountHt: Money.of(data.amountHt).toFixed(),
        note: data.note,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_receipt.create",
      entityType: "credit_request",
      entityId: r.id,
      after: { receiptId: row!.id, number: data.creditNoteNumber, date: data.creditNoteDate, amountHt: data.amountHt },
    });
    return (await refreshCreditSettlementUnchecked(tx, ctx.organizationId, r.id, ctx.userId))!;
  });
}

/** Annule un avoir noté par erreur (motif obligatoire) ; un avoir venant d'une pièce d'achat s'annule avec la pièce. */
export async function cancelCreditReceipt(ctx: AccessContext, receiptId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new CreditReceiptError("Indiquez pourquoi cet avoir est retiré.");
  if (!isUuid(receiptId)) throw new CreditReceiptError("Avoir introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const [x] = await tx
      .select()
      .from(R())
      .where(and(eq(R().id, receiptId), eq(R().organizationId, ctx.organizationId), isNull(R().cancelledAt)));
    if (!x) throw new CreditReceiptError("Avoir introuvable ou déjà retiré.", { code: "introuvable" });
    const r = await loadRequest(ctx, x.requestId, tx);
    if (x.purchaseInvoiceId)
      throw new CreditReceiptError("Cet avoir est une pièce d'achat : annulez-la depuis la page de l'avoir.");
    if (r.status === "refused" || r.status === "cancelled")
      throw new CreditReceiptError("Demande refusée ou annulée : son historique est figé.");
    const [done] = await tx
      .update(R())
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(R().id, x.id), isNull(R().cancelledAt)))
      .returning({ id: R().id });
    if (!done) throw new CreditReceiptError("Avoir introuvable ou déjà retiré.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_receipt.cancel",
      entityType: "credit_request",
      entityId: r.id,
      before: { receiptId: x.id, number: x.creditNoteNumber, amountHt: x.amountHt },
      after: { reason: why },
    });
    const s = await refreshCreditSettlementUnchecked(tx, ctx.organizationId, r.id, ctx.userId);
    return { requestId: r.id, remainingHt: s?.remainingHt ?? Money.zero() };
  });
}

/**
 * Le responsable accepte l'avoir partiel comme solde : le reste est abandonné (décision humaine, motif obligatoire, journal).
 * Réservé à qui peut valider les achats (`purchases.approve`) : un salarié qui note un avoir ne peut pas clore un litige.
 */
export async function waiveCreditRemainder(ctx: AccessContext, requestId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.approve");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new CreditReceiptError("Indiquez pourquoi le reste n'est plus réclamé.");
  return dbx.transaction(async (tx) => {
    const r = await loadRequest(ctx, requestId, tx);
    await tx.execute(sql`SELECT id FROM credit_requests WHERE id = ${r.id} FOR UPDATE`);
    const [cur] = await tx.select().from(C()).where(eq(C().id, r.id));
    if (cur?.status !== "partial") throw new CreditReceiptError("Seul un avoir partiel peut être accepté comme solde.");
    const remaining = Money.of(cur.totalHt).sub(Money.of(cur.creditedHt ?? "0"));
    await tx
      .update(C())
      .set({ remainderWaivedAt: new Date(), closeReason: why.slice(0, 300), updatedAt: new Date() })
      .where(eq(C().id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.waive_remainder",
      entityType: "credit_request",
      entityId: r.id,
      before: { status: "partial", remainingHt: remaining.toFixed() },
      after: { reason: why },
    });
    return (await refreshCreditSettlementUnchecked(tx, ctx.organizationId, r.id, ctx.userId))!;
  });
}

export interface CreditReceiptView {
  id: string;
  number: string;
  date: string;
  amountHt: Money;
  note: string | null;
  purchaseInvoiceId: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  /** Autres demandes de ce fournisseur où le même numéro d'avoir est noté (doublon possible). */
  alsoOn: { requestId: string; number: string; amountHt: Money }[];
}

/** Avoirs reçus d'une demande (annulés compris, pour l'historique), avec les doublons possibles chez le même fournisseur. */
export async function creditReceiptsUnchecked(
  organizationId: string,
  requestId: string,
  supplierId: string,
  dbx: DB = defaultDb,
): Promise<CreditReceiptView[]> {
  const rows = await dbx
    .select()
    .from(R())
    .where(and(eq(R().organizationId, organizationId), eq(R().requestId, requestId)))
    .orderBy(asc(R().creditNoteDate), asc(R().createdAt));
  if (!rows.length) return [];
  const others = await dbx
    .select({ requestId: R().requestId, number: C().number, noteNumber: R().creditNoteNumber, amountHt: R().amountHt })
    .from(R())
    .innerJoin(C(), eq(C().id, R().requestId))
    .where(
      and(
        eq(R().organizationId, organizationId),
        eq(R().supplierId, supplierId),
        ne(R().requestId, requestId),
        isNull(R().cancelledAt),
        inArray(C().status, ["open", "sent", "partial", "accepted"]),
      ),
    );
  return rows.map((x) => ({
    id: x.id,
    number: x.creditNoteNumber,
    date: x.creditNoteDate,
    amountHt: Money.of(x.amountHt),
    note: x.note,
    purchaseInvoiceId: x.purchaseInvoiceId,
    cancelledAt: x.cancelledAt,
    cancelReason: x.cancelReason,
    alsoOn: x.cancelledAt
      ? []
      : others
          .filter((o) => creditNoteKey(o.noteNumber) === creditNoteKey(x.creditNoteNumber))
          .map((o) => ({ requestId: o.requestId, number: o.number, amountHt: Money.of(o.amountHt) })),
  }));
}

/** Avoir fournisseur lu dans Pennylane, proposé pour une demande (jamais noté sans clic). */
export interface PennylaneCreditCandidate {
  recordId: string;
  number: string;
  date: string;
  /** Montant TTC de l'avoir, positif. */
  amountTtc: string;
  /** HT = TTC − TVA si Pennylane donne la TVA ; null sinon (à saisir). */
  amountHt: string | null;
  thirdParty: string | null;
}

/**
 * Avoirs du fournisseur trouvés dans Pennylane (audit Achats du 20/12/2026, lot 3) : factures fournisseurs de montant
 * négatif de l'établissement, au nom proche du fournisseur, datées du jour de la demande ou après (un avoir ne précède pas sa demande), dont le numéro
 * n'est noté sur aucune demande de ce fournisseur. Simple proposition : la personne choisit et confirme le montant.
 * Hypothèse documentée (K-690) : Pennylane renvoie un avoir fournisseur comme une facture de montant négatif.
 */
export async function pennylaneCreditCandidatesUnchecked(
  organizationId: string,
  req: { establishmentId: string; supplierId: string; supplierName: string; requestDate: string },
  dbx: DB = defaultDb,
): Promise<PennylaneCreditCandidate[]> {
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({
      id: R.id,
      number: R.number,
      date: R.date,
      amount: R.amount,
      tax: R.tax,
      thirdParty: R.thirdParty,
      label: R.label,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, req.establishmentId),
        eq(R.kind, "supplier_invoice"),
        sql`${R.amount} < 0`,
        // Un avoir archivé ou supprimé dans Pennylane ne se propose plus (C19-114).
        sql`${R.raw}->>'archived_at' IS NULL`,
        sql`${R.date} >= ${req.requestDate}`,
      ),
    )
    .orderBy(asc(R.date))
    .limit(200);
  if (!rows.length) return [];
  const used = await dbx
    .select({ n: schema.creditRequestReceipts.creditNoteNumber })
    .from(schema.creditRequestReceipts)
    .where(
      and(
        eq(schema.creditRequestReceipts.organizationId, organizationId),
        eq(schema.creditRequestReceipts.supplierId, req.supplierId),
        isNull(schema.creditRequestReceipts.cancelledAt),
      ),
    );
  const usedKeys = new Set(used.map((u) => creditNoteKey(u.n)));
  const name = normalizeLabel(req.supplierName);
  return rows
    .filter((r) => r.number && r.date && r.amount)
    .filter((r) =>
      r.thirdParty
        ? labelSimilarity(req.supplierName, r.thirdParty) >= 0.6
        : !!r.label && normalizeLabel(r.label).includes(name),
    )
    .filter((r) => !usedKeys.has(creditNoteKey(r.number!)))
    .slice(0, 5)
    .map((r) => {
      const ttc = new D(r.amount!).abs();
      const ht = r.tax !== null ? ttc.minus(new D(r.tax).abs()) : null;
      return {
        recordId: r.id,
        number: r.number!,
        date: r.date!,
        amountTtc: ttc.toFixed(2),
        amountHt: ht && ht.gt(0) ? ht.toFixed(2) : null,
        thirdParty: r.thirdParty,
      };
    });
}
