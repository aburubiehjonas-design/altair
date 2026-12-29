/**
 * Demandes d'avoir fournisseurs (lot 3 bis, étape 3).
 * Cycle : ouverte → envoyée → avoir partiel reçu → avoir reçu (couverte entièrement, ou reste abandonné par un responsable),
 * ou refusée ; annulable tant qu'aucun avoir n'est arrivé. Les avoirs reçus sont suivis dans `credit-receipts.ts`.
 * Une demande n'a aucun effet comptable ni sur le stock : seul l'avoir saisi dans Achats compte.
 * Envoi : e-mail prérempli, ou depuis la boîte d'envoi du restaurant (v0.250, `credit-auto.ts`) ; création automatique à la réception avec écart.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, priceGapWithinTolerance, claimablePriceGap, unitPriceGap } from "@/lib/finance";
import { countCovering } from "@/lib/services/purchasing/stocks-mouvements";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock";
import { orderLineRefs } from "@/lib/services/purchasing/orders-lecture";
import { receptionControlUnchecked } from "@/lib/services/purchasing/orders-controle";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { orderInvoiceUnchecked } from "@/lib/services/purchasing/supplier-control-factures";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { DomainError, isDuplicate } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { creditReceiptsUnchecked, pennylaneCreditCandidatesUnchecked } from "@/lib/services/finance/credit-receipts";
import { motifSaisi } from "@/lib/format/motif";

export class CreditRequestError extends DomainError {}

/** Commentaire d'une demande préparée toute seule à la réception : une note pour l'équipe, jamais écrite au fournisseur. */
export const AUTO_CREDIT_COMMENT = "Créée automatiquement à la réception : écarts entre la livraison et la commande.";
/** Commentaire à montrer au fournisseur (e-mail et PDF), ou null. */
export const supplierComment = (comment: string | null) => (comment === AUTO_CREDIT_COMMENT ? null : comment);

export type CreditStatus = "open" | "sent" | "partial" | "accepted" | "refused" | "cancelled";
export const CREDIT_STATUS_LABELS: Record<CreditStatus, string> = {
  open: "À envoyer",
  sent: "Envoyée",
  partial: "Avoir partiel reçu",
  accepted: "Avoir reçu",
  refused: "Refusée",
  cancelled: "Annulée",
};
export const CREDIT_REASONS = [
  { code: "manquant", label: "Produit manquant" },
  { code: "abime", label: "Produit abîmé" },
  { code: "non_conforme", label: "Non conforme à la commande" },
  { code: "erreur_prix", label: "Erreur de prix" },
  { code: "erreur_quantite", label: "Erreur de quantité facturée" },
  { code: "dlc_courte", label: "Date limite trop courte" },
  { code: "autre", label: "Autre" },
] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number]["code"];
export const creditReasonLabel = (code: string) => CREDIT_REASONS.find((r) => r.code === code)?.label ?? code;

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const today = () => parisDate(new Date());
const num = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`)
    .refine((v) => !/^\d{1,13}(\.\d+)?$/.test(v) || new D(v).gt(0), `${label} : doit être supérieur à 0`);
const optUuid = (msg: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), msg);

const decimalText = (v: unknown) => typedNumber(typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/**
 * Erreur de prix (v0.250, demande du porteur : « prix mercuriale, prix du BL et automatiquement le calcul de la différence ») :
 * avec les deux prix, le prix unitaire réclamé est leur différence, calculée ici (le prix saisi est ignoré). Un prix du BL
 * qui ne dépasse pas la mercuriale est refusé ; sans les deux prix (ou pour un autre motif), la ligne garde son prix saisi.
 */
function priceGapLine(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const l = raw as Record<string, unknown>;
  const e = decimalText(l.expectedUnitPriceHt),
    d = decimalText(l.deliveredUnitPriceHt);
  const ok = (v: string) => /^\d{1,13}(\.\d{1,6})?$/.test(v);
  if (l.reason !== "erreur_prix" || !e || !d) return { ...l, expectedUnitPriceHt: null, deliveredUnitPriceHt: null };
  if (!ok(e) || !ok(d)) return { ...l, unitPriceHt: "x", expectedUnitPriceHt: null, deliveredUnitPriceHt: null };
  const gap = new D(d).minus(e);
  if (gap.lte(0)) return { ...l, unitPriceHt: "0", expectedUnitPriceHt: null, deliveredUnitPriceHt: null };
  return {
    ...l,
    unitPriceHt: gap.toFixed(),
    expectedUnitPriceHt: new D(e).toFixed(6),
    deliveredUnitPriceHt: new D(d).toFixed(6),
  };
}

export const creditRequestSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  supplierId: z.string().uuid("Fournisseur obligatoire"),
  requestDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  purchaseOrderId: optUuid("Commande invalide"),
  invoiceId: optUuid("Facture invalide"),
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Retirer du stock la marchandise rendue ou inutilisable (abîmée, non conforme, date courte, autre). */
  removeFromStock: z.boolean().default(false),
  lines: z
    .array(
      z.preprocess(
        priceGapLine,
        z.object({
          itemId: optUuid("Produit invalide"),
          label: z.string().trim().min(1, "Désignation obligatoire").max(200),
          unit: z.string().trim().min(1, "Unité obligatoire").max(20),
          category: z.string().trim().min(1).max(40).default("food"),
          reason: z.enum(CREDIT_REASONS.map((r) => r.code) as [CreditReason, ...CreditReason[]], {
            message: "Motif invalide",
          }),
          quantity: num("Quantité", 4),
          unitPriceHt: num("Prix unitaire HT", 6),
          note: z
            .string()
            .trim()
            .max(300)
            .optional()
            .nullable()
            .transform((v) => v || null),
          expectedUnitPriceHt: z.string().nullable().default(null),
          deliveredUnitPriceHt: z.string().nullable().default(null),
        }),
      ),
    )
    .min(1, "Ajoutez au moins une ligne")
    .max(200, "200 lignes au maximum"),
});
export type CreditRequestInput = z.input<typeof creditRequestSchema>;

/** Motifs pour lesquels la marchandise est physiquement là et peut être retirée du stock. */
export const REMOVABLE_REASONS: readonly string[] = ["abime", "non_conforme", "dlc_courte", "autre"];

/** Montant d'une ligne : quantité × prix unitaire HT, arrondi au centime. */
export const creditLineAmount = (quantity: string, unitPriceHt: string) =>
  Money.of(new D(quantity).times(unitPriceHt)).round();

async function loadRequest(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [r] = await dbx
    .select()
    .from(schema.creditRequests)
    .where(and(eq(schema.creditRequests.id, id), eq(schema.creditRequests.organizationId, ctx.organizationId)));
  if (!r) return null;
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}
const CHANGED_MEANWHILE = "La demande d'avoir vient d'être modifiée (envoyée, soldée ou annulée) : rechargez la page.";
async function mustLoad(ctx: AccessContext, id: string, dbx: DB, allowed: CreditStatus[]) {
  const r = await loadRequest(ctx, id, dbx);
  if (!r) throw new CreditRequestError("Demande d'avoir introuvable.", { code: "introuvable" });
  if (!allowed.includes(r.status as CreditStatus))
    throw new CreditRequestError(
      `Action impossible : demande ${CREDIT_STATUS_LABELS[r.status as CreditStatus].toLowerCase()}.`,
    );
  return r;
}

/** La demande déjà enregistrée réclame exactement ces lignes, avec autant de produits retirés du stock. */
async function memesLignes(
  tx: Pick<DB, "select">,
  requestId: string,
  lines: { itemId: string | null; label: string; reason: string; quantity: string; unitPriceHt: string }[],
  retirees: number,
) {
  const L = schema.creditRequestLines,
    S = schema.stockLosses;
  const cle = (l: (typeof lines)[number]) =>
    [l.itemId ?? "", l.label, l.reason, new D(l.quantity).toFixed(4), new D(l.unitPriceHt).toFixed(6)].join("|");
  const deja = await tx.select().from(L).where(eq(L.requestId, requestId)).orderBy(asc(L.position));
  if (deja.map(cle).join("\n") !== lines.map(cle).join("\n")) return false;
  return (await tx.select({ id: S.id }).from(S).where(eq(S.creditRequestId, requestId))).length === retirees;
}

export async function createCreditRequest(ctx: AccessContext, input: CreditRequestInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const data = creditRequestSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  if (data.requestDate > today()) throw new CreditRequestError("La date de la demande ne peut pas être dans le futur.");
  const [sup] = await dbx
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, data.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!sup) throw new CreditRequestError("Fournisseur introuvable.", { code: "introuvable" });
  let purchaseOrderId = data.purchaseOrderId;
  if (data.invoiceId) {
    const [inv] = await dbx
      .select()
      .from(schema.purchaseInvoices)
      .where(
        and(
          eq(schema.purchaseInvoices.id, data.invoiceId),
          eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        ),
      );
    if (!inv || inv.cancelledAt || inv.kind !== "invoice")
      throw new CreditRequestError("La facture concernée est introuvable ou annulée.", { code: "introuvable" });
    if (inv.supplierId !== data.supplierId || inv.establishmentId !== data.establishmentId)
      throw new CreditRequestError("La facture concernée doit avoir le même fournisseur et le même établissement.");
    purchaseOrderId ??= inv.purchaseOrderId;
  }
  if (purchaseOrderId) {
    const [po] = await dbx
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.id, purchaseOrderId),
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        ),
      );
    if (!po || po.status !== "received") throw new CreditRequestError("La commande concernée doit être réceptionnée.");
    if (po.supplierId !== data.supplierId || po.establishmentId !== data.establishmentId)
      throw new CreditRequestError("La commande concernée doit avoir le même fournisseur et le même établissement.");
  }
  const itemIds = [...new Set(data.lines.map((l) => l.itemId).filter((v): v is string => !!v))];
  if (itemIds.length) {
    const found = await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
      );
    if (found.length !== itemIds.length)
      throw new CreditRequestError("Un produit est introuvable.", { code: "introuvable" });
  }
  const amounts = data.lines.map((l, i) => {
    const a = creditLineAmount(l.quantity, l.unitPriceHt);
    if (a.isZero() || a.isNegative()) throw new CreditRequestError(`Ligne ${i + 1} : montant inférieur à 1 centime.`);
    return a;
  });
  const total = Money.sum(amounts);
  // Retrait du stock : une perte « retour fournisseur » par ligne concernée, valorisée au dernier prix connu.
  const removals = data.removeFromStock
    ? data.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.itemId && REMOVABLE_REASONS.includes(l.reason))
    : [];
  if (data.removeFromStock && !removals.length)
    throw new CreditRequestError(
      "Aucune ligne à retirer du stock : seuls les produits abîmés, non conformes, à date courte ou « autre » liés à un produit suivi peuvent l'être.",
    );
  let units = new Map<string, string>(),
    prices = new Map<string, { price: string }>();
  if (removals.length) {
    assertPermission(ctx, "stock.manage");
    // Même règle qu'une perte saisie dans Stocks : rien ne sort du stock d'un mois clôturé (C19-146).
    await assertStockPeriodOpen(
      dbx,
      ctx.organizationId,
      data.establishmentId,
      data.requestDate,
      (m) =>
        new CreditRequestError(`${m} Vous pouvez aussi enregistrer la demande sans retirer les produits du stock.`),
    );
    const ids = [...new Set(removals.map(({ l }) => l.itemId!))];
    units = new Map(
      (
        await dbx
          .select({ id: schema.purchaseItems.id, unit: schema.purchaseItems.unit })
          .from(schema.purchaseItems)
          .where(inArray(schema.purchaseItems.id, ids))
      ).map((r) => [r.id, r.unit]),
    );
    for (const { l, i } of removals)
      if (units.get(l.itemId!) !== l.unit)
        throw new CreditRequestError(
          `Ligne ${i + 1} : « ${l.label} » est suivi en ${units.get(l.itemId!)}, indiquez la quantité dans cette unité pour la retirer du stock.`,
        );
    prices = await lastPricesUnchecked(ctx, [data.establishmentId], data.requestDate, ids, dbx, {
      currentUnit: true,
    });
  }
  const year = data.requestDate.slice(0, 4);
  for (let attempt = 0; attempt < 5; attempt++) {
    const [{ max }] = (await dbx
      .select({ max: sql<number>`coalesce(max(substring(${schema.creditRequests.number} from 9)::int), 0)` })
      .from(schema.creditRequests)
      .where(
        and(
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          sql`${schema.creditRequests.number} like ${`DA-${year}-%`}`,
        ),
      )) as [{ max: number }];
    const number = `DA-${year}-${String(max + 1 + attempt).padStart(4, "0")}`;
    try {
      return await dbx.transaction(async (tx) => {
        const nouvelle = {
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          supplierId: data.supplierId,
          requestDate: data.requestDate,
          purchaseOrderId,
          invoiceId: data.invoiceId,
          totalHt: total.toFixed(),
          comment: data.comment,
          createdBy: ctx.userId,
        };
        // Envoyée deux fois, la même demande réclamait deux fois l'avoir et retirait deux fois le stock (C19-507).
        const deja = await dejaSaisi(tx, schema.creditRequests, `avoir:${ctx.organizationId}`, {
          ...nouvelle,
          status: "open",
        });
        if (deja && (await memesLignes(tx, deja.id, data.lines, removals.length))) return deja;
        const [row] = await tx
          .insert(schema.creditRequests)
          .values({ ...nouvelle, number })
          .returning();
        await tx.insert(schema.creditRequestLines).values(
          data.lines.map((l, i) => ({
            organizationId: ctx.organizationId,
            requestId: row!.id,
            position: i + 1,
            itemId: l.itemId,
            label: l.label,
            unit: l.unit,
            category: l.category,
            reason: l.reason,
            quantity: new D(l.quantity).toFixed(4),
            unitPriceHt: new D(l.unitPriceHt).toFixed(6),
            amountHt: amounts[i]!.toFixed(),
            note: l.note,
            expectedUnitPriceHt: l.expectedUnitPriceHt,
            deliveredUnitPriceHt: l.deliveredUnitPriceHt,
          })),
        );
        for (const { l } of removals) {
          const q = new D(l.quantity),
            p = prices.get(l.itemId!);
          const [loss] = await tx
            .insert(schema.stockLosses)
            .values({
              organizationId: ctx.organizationId,
              establishmentId: data.establishmentId,
              itemId: l.itemId!,
              lossDate: data.requestDate,
              quantity: q.toFixed(4),
              reason: "retour_fournisseur",
              comment: `Demande d'avoir ${number}`,
              unitCost: p?.price ?? null,
              value: p ? Money.of(q.times(p.price)).round().toFixed() : null,
              createdBy: ctx.userId,
              creditRequestId: row!.id,
            })
            .returning();
          await writeAudit(tx, {
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            action: "loss.create",
            entityType: "stock_loss",
            entityId: loss!.id,
            after: loss,
          });
        }
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "credit_request.create",
          entityType: "credit_request",
          entityId: row!.id,
          after: { ...row, lines: data.lines.length },
        });
        return row!;
      });
    } catch (e) {
      if (!isDuplicate(e, "credit_requests_number_uq")) throw e;
    }
  }
  throw new CreditRequestError("Numérotation impossible, réessayez.");
}

export async function markCreditRequestSent(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await mustLoad(ctx, id, dbx, ["open"]);
  await dbx.transaction(async (tx) => {
    const sent = await tx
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
    if (!sent.length) throw new CreditRequestError(CHANGED_MEANWHILE);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.send",
      entityType: "credit_request",
      entityId: id,
      before: { status: "open" },
      after: { status: "sent" },
    });
  });
}

/**
 * Refus du fournisseur ou abandon : la demande est figée. `countedOn` : inventaire validé qui compte déjà le jour de la sortie de
 * stock annulée ; le stock ne change donc pas, l'écran le dit (CMD-317).
 */
export async function closeCreditRequest(
  ctx: AccessContext,
  id: string,
  outcome: "refused" | "cancelled",
  reason: string,
  dbx: DB = defaultDb,
): Promise<{ countedOn: string | null }> {
  assertPermission(ctx, "purchases.manage");
  let countedOn: string | null = null;
  // Avoir partiel déjà reçu : le fournisseur peut refuser le reste, mais la demande ne s'annule plus (argent déjà reçu).
  const r = await mustLoad(ctx, id, dbx, outcome === "refused" ? ["open", "sent", "partial"] : ["open", "sent"]);
  const why = motifSaisi(reason);
  if (why.length < 3)
    throw new CreditRequestError(
      outcome === "refused" ? "Indiquez la réponse du fournisseur." : "Indiquez le motif de l'annulation.",
    );
  if (outcome === "cancelled") {
    // La marchandise revient en stock au jour de sa sortie : refusé si ce mois est clôturé (C19-146).
    const L = schema.stockLosses;
    const back = await dbx
      .selectDistinct({ date: L.lossDate })
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), eq(L.creditRequestId, id), isNull(L.cancelledAt)));
    for (const { date } of back) {
      await assertStockPeriodOpen(dbx, ctx.organizationId, r.establishmentId, date, (m) => new CreditRequestError(m));
      countedOn = await countCovering(ctx, r.establishmentId, date, dbx);
    }
  }
  await dbx.transaction(async (tx) => {
    // Statut revérifié dans l'UPDATE : un avoir a pu solder la demande depuis le contrôle ci-dessus.
    const [closed] = await tx
      .update(schema.creditRequests)
      .set({
        status: outcome,
        closedAt: new Date(),
        closedBy: ctx.userId,
        closeReason: why.slice(0, 300),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.creditRequests.id, id),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          inArray(schema.creditRequests.status, outcome === "refused" ? ["open", "sent", "partial"] : ["open", "sent"]),
        ),
      )
      .returning({ id: schema.creditRequests.id });
    if (!closed) throw new CreditRequestError(CHANGED_MEANWHILE);
    if (outcome === "cancelled") {
      // Demande abandonnée : la marchandise retirée du stock y revient.
      const losses = await tx
        .update(schema.stockLosses)
        .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: `Demande d'avoir ${r.number} annulée` })
        .where(and(eq(schema.stockLosses.creditRequestId, id), isNull(schema.stockLosses.cancelledAt)))
        .returning({ id: schema.stockLosses.id });
      for (const l of losses)
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "loss.cancel",
          entityType: "stock_loss",
          entityId: l.id,
          after: { reason: "demande d'avoir annulée" },
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `credit_request.${outcome === "refused" ? "refuse" : "cancel"}`,
      entityType: "credit_request",
      entityId: id,
      before: { status: r.status },
      after: { status: outcome, reason: why },
    });
  });
  return { countedOn };
}

export async function listCreditRequests(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { status?: string; supplierId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      req: schema.creditRequests,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      orderNumber: schema.purchaseOrders.number,
    })
    .from(schema.creditRequests)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.creditRequests.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.creditRequests.establishmentId))
    .leftJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.creditRequests.purchaseOrderId))
    .where(
      and(
        eq(schema.creditRequests.organizationId, ctx.organizationId),
        inArray(schema.creditRequests.establishmentId, establishmentIds),
        opts.status === "ouvertes"
          ? inArray(schema.creditRequests.status, ["open", "sent", "partial"])
          : opts.status
            ? eq(schema.creditRequests.status, opts.status)
            : undefined,
        opts.supplierId && isUuid(opts.supplierId) ? eq(schema.creditRequests.supplierId, opts.supplierId) : undefined,
      ),
    )
    .orderBy(
      sql`case ${schema.creditRequests.status} when 'open' then 0 when 'partial' then 1 when 'sent' then 2 else 3 end`,
      desc(schema.creditRequests.requestDate),
      desc(schema.creditRequests.createdAt),
    );
  // Écart entre deux dates calendaires de Paris (la date d'envoi aussi, pas sa date UTC).
  const t = Date.parse(today());
  // Avoir partiel : le fournisseur a répondu, le reste s'attend depuis son dernier avoir, comme à la relance (CMD-362).
  const R = schema.creditRequestReceipts;
  const partial = rows.filter((r) => r.req.status === "partial").map((r) => r.req.id);
  const answered = new Map(
    partial.length
      ? (
          await dbx
            .select({ id: R.requestId, at: max(R.createdAt) })
            .from(R)
            .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.requestId, partial), isNull(R.cancelledAt)))
            .groupBy(R.requestId)
        ).map((x) => [x.id, x.at])
      : [],
  );
  return rows.map((r) => {
    const since =
      r.req.status === "sent" || r.req.status === "partial" ? (answered.get(r.req.id) ?? r.req.sentAt) : null;
    return {
      ...r,
      waitingDays: since ? Math.max(0, Math.round((t - Date.parse(parisDate(since))) / 86_400_000)) : null,
    };
  });
}

/** Reste à récupérer d'une demande : montant demandé moins les avoirs déjà reçus, jamais négatif. */
export function remainingOf(req: { status: string; totalHt: string; creditedHt: string | null }): Money {
  if (req.status !== "open" && req.status !== "sent" && req.status !== "partial") return Money.zero();
  const rest = Money.of(req.totalHt).sub(Money.of(req.creditedHt ?? "0"));
  return rest.isNegative() ? Money.zero() : rest;
}

/** Montant HT encore à récupérer sur les demandes non soldées (à envoyer, envoyées, avoir partiel reçu). */
export function pendingTotal(rows: Awaited<ReturnType<typeof listCreditRequests>>) {
  return Money.sum(rows.map((r) => remainingOf(r.req)));
}

export async function getCreditRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const r = await loadRequest(ctx, id, dbx);
  if (!r) return null;
  const [sup] = await dbx.select().from(schema.suppliers).where(eq(schema.suppliers.id, r.supplierId));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const rawLines = await dbx
    .select({
      line: schema.creditRequestLines,
      unit: schema.purchaseItems.unit,
      supplierRef: schema.purchaseItems.supplierRef,
      defaultSupplierId: schema.purchaseItems.defaultSupplierId,
    })
    .from(schema.creditRequestLines)
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.creditRequestLines.itemId))
    .where(eq(schema.creditRequestLines.requestId, id))
    .orderBy(asc(schema.creditRequestLines.position));
  // La référence de CE fournisseur, comme sur le bon de commande : la fiche peut porter celle d'un autre (CMD-338).
  const refs = await orderLineRefs(
    ctx,
    r.supplierId,
    rawLines.flatMap((l) => (l.line.itemId && l.unit ? [{ ...l, line: { itemId: l.line.itemId }, unit: l.unit }] : [])),
    dbx,
  );
  const lines = rawLines.map(({ line }) => ({
    line,
    supplierRef: (line.itemId && refs.get(line.itemId)) || null,
  }));
  const [order] = r.purchaseOrderId
    ? await dbx
        .select({
          id: schema.purchaseOrders.id,
          number: schema.purchaseOrders.number,
          receivedDate: schema.purchaseOrders.receivedDate,
          deliveryNoteNumber: schema.purchaseOrders.deliveryNoteNumber,
        })
        .from(schema.purchaseOrders)
        .where(eq(schema.purchaseOrders.id, r.purchaseOrderId))
    : [];
  const [invoice] = r.invoiceId
    ? await dbx
        .select({
          id: schema.purchaseInvoices.id,
          number: schema.purchaseInvoices.invoiceNumber,
          date: schema.purchaseInvoices.invoiceDate,
        })
        .from(schema.purchaseInvoices)
        .where(eq(schema.purchaseInvoices.id, r.invoiceId))
    : [];
  const receipts = await creditReceiptsUnchecked(ctx.organizationId, id, r.supplierId, dbx);
  const removed = await dbx
    .select({
      id: schema.stockLosses.id,
      quantity: schema.stockLosses.quantity,
      itemId: schema.stockLosses.itemId,
      cancelledAt: schema.stockLosses.cancelledAt,
    })
    .from(schema.stockLosses)
    .where(eq(schema.stockLosses.creditRequestId, id));
  const gap = r.creditedHt ? Money.of(r.creditedHt).sub(Money.of(r.totalHt)) : null;
  const active = receipts.filter((x) => !x.cancelledAt);
  // Lot 3 de l'audit Achats du 20/12 : avoirs du fournisseur déjà dans Pennylane, proposés (jamais notés sans clic).
  const pennylaneCredits = ["open", "sent", "partial"].includes(r.status)
    ? await pennylaneCreditCandidatesUnchecked(
        ctx.organizationId,
        {
          establishmentId: r.establishmentId,
          supplierId: r.supplierId,
          supplierName: sup!.name,
          requestDate: r.requestDate,
        },
        dbx,
      )
    : [];
  return {
    req: r,
    supplier: sup!,
    establishmentName: est?.name ?? "",
    lines,
    order: order ?? null,
    invoice: invoice ?? null,
    /** Avoirs reçus (annulés compris) ; le premier non annulé reste exposé seul pour les écrans d'avant les avoirs partiels. */
    receipts,
    pennylaneCredits,
    creditNote: active[0]
      ? {
          id: active[0].purchaseInvoiceId,
          number: active[0].number,
          date: active[0].date,
          totalHt: active[0].amountHt.toFixed(),
        }
      : null,
    remainingHt: remainingOf(r),
    gap: gap && !gap.isZero() ? gap : null,
    removed,
  };
}

export const MAX_CREDIT_PHOTOS = 4;
export const MAX_CREDIT_PHOTO_BYTES = 5 * 1024 * 1024;

/** Photos de la demande (sans le contenu), dans l'ordre d'ajout. */
export async function listCreditPhotos(ctx: AccessContext, requestId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const r = await loadRequest(ctx, requestId, dbx);
  if (!r) return [];
  return dbx
    .select({
      id: schema.creditRequestPhotos.id,
      mime: schema.creditRequestPhotos.mime,
      size: schema.creditRequestPhotos.size,
      createdAt: schema.creditRequestPhotos.createdAt,
    })
    .from(schema.creditRequestPhotos)
    .where(
      and(
        eq(schema.creditRequestPhotos.requestId, r.id),
        eq(schema.creditRequestPhotos.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.creditRequestPhotos.createdAt));
}

/** Ajoute une photo (preuve du produit abîmé, manquant ou non conforme) tant que la demande n'est pas soldée. */
export async function addCreditPhoto(ctx: AccessContext, requestId: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!bytes.length) throw new CreditRequestError("Choisissez une photo.");
  if (bytes.length > MAX_CREDIT_PHOTO_BYTES) throw new CreditRequestError("Photo trop lourde : 5 Mo au maximum.");
  const mime = sniffMime(bytes);
  if (!mime || !mime.startsWith("image/"))
    throw new CreditRequestError("La photo doit être une image JPEG, PNG ou WebP.");
  return dbx.transaction(async (tx) => {
    const r = await mustLoad(ctx, requestId, tx, ["open", "sent", "partial"]);
    await tx.execute(sql`SELECT id FROM credit_requests WHERE id = ${r.id} FOR UPDATE`);
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.creditRequestPhotos)
      .where(eq(schema.creditRequestPhotos.requestId, r.id))) as [{ n: number }];
    if (n >= MAX_CREDIT_PHOTOS) throw new CreditRequestError(`${MAX_CREDIT_PHOTOS} photos au maximum par demande.`);
    const [row] = await tx
      .insert(schema.creditRequestPhotos)
      .values({
        organizationId: ctx.organizationId,
        requestId: r.id,
        mime,
        size: bytes.length,
        data: Buffer.from(bytes),
        createdBy: ctx.userId,
      })
      .returning({ id: schema.creditRequestPhotos.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.photo_add",
      entityType: "credit_request",
      entityId: r.id,
      after: { photoId: row!.id, mime, size: bytes.length },
    });
    return { id: row!.id };
  });
}

/** Retire une photo ajoutée par erreur (demande encore ouverte ou envoyée). */
export async function removeCreditPhoto(ctx: AccessContext, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(photoId)) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const [p] = await tx
      .select({ id: schema.creditRequestPhotos.id, requestId: schema.creditRequestPhotos.requestId })
      .from(schema.creditRequestPhotos)
      .where(
        and(
          eq(schema.creditRequestPhotos.id, photoId),
          eq(schema.creditRequestPhotos.organizationId, ctx.organizationId),
        ),
      );
    if (!p) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
    const r = await mustLoad(ctx, p.requestId, tx, ["open", "sent", "partial"]);
    await tx.delete(schema.creditRequestPhotos).where(eq(schema.creditRequestPhotos.id, p.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.photo_remove",
      entityType: "credit_request",
      entityId: r.id,
      before: { photoId: p.id },
    });
    return { requestId: r.id };
  });
}

/** Contenu d'une photo, servi seulement aux personnes qui ont accès à l'établissement de la demande. */
export async function readCreditPhoto(ctx: AccessContext, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!isUuid(photoId)) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select({
      requestId: schema.creditRequestPhotos.requestId,
      data: schema.creditRequestPhotos.data,
      mime: schema.creditRequestPhotos.mime,
    })
    .from(schema.creditRequestPhotos)
    .where(
      and(
        eq(schema.creditRequestPhotos.id, photoId),
        eq(schema.creditRequestPhotos.organizationId, ctx.organizationId),
      ),
    );
  if (!p) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  const r = await loadRequest(ctx, p.requestId, dbx);
  if (!r) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}

export type CreditSuggestion = {
  itemId: string | null;
  label: string;
  unit: string;
  category: string;
  reason: CreditReason;
  quantity: string;
  unitPriceHt: string;
  note: string;
  /** Erreur de prix (v0.250) : prix mercuriale (commandé) et prix du BL ; `unitPriceHt` = leur différence. */
  expectedUnitPriceHt?: string | null;
  deliveredUnitPriceHt?: string | null;
};

const fmt = (d: D) => d.toDecimalPlaces(4).toString().replace(".", ",");

type OrderLine = typeof schema.purchaseOrderLines.$inferSelect;
type Reception = Awaited<ReturnType<typeof receptionControlUnchecked>>;
type OrderInvoice = Awaited<ReturnType<typeof orderInvoiceUnchecked>>;
type Matched = NonNullable<OrderInvoice["match"]>["lines"][number];
/** Écart vu à la réception que la facture ne compte pas : dit à l'écran, jamais réclamé. */
type ClearedClaim = { itemId: string; reason: "manquant" | "erreur_prix"; quantity: D | null; text: string };

/** Réclamations d'une ligne de la commande, rangées dans `out` (à réclamer), `cleared` (sans objet) et `all` (reçu). */
function claimsOfLine(
  l: OrderLine,
  base: Pick<CreditSuggestion, "itemId" | "label" | "unit" | "category" | "note">,
  {
    control: c,
    reception,
    pl,
    billedInPennylane,
    tolerance,
  }: {
    control: Reception["lines"][number] | undefined;
    reception: Reception;
    pl: OrderInvoice;
    billedInPennylane: boolean;
    tolerance: Parameters<typeof priceGapWithinTolerance>[2];
  },
  { out, cleared, all }: { out: CreditSuggestion[]; cleared: ClearedClaim[]; all: CreditSuggestion[] },
) {
  const { label: name, unit } = base;
  const received = new D(l.receivedQuantity ?? "0");
  const price = new D(l.unitPriceHt),
    rprice = new D(l.receivedUnitPriceHt ?? l.unitPriceHt);
  const sug = c?.control.creditSuggestions;
  if (sug?.erreurQuantite.gt(0))
    out.push({
      ...base,
      reason: "erreur_quantite",
      quantity: sug.erreurQuantite.toString(),
      unitPriceHt: (c!.invoicedUnitPrice ?? rprice).toString(),
      note: `Facturé ${fmt(c!.invoiced!)} ${unit}, reçu ${fmt(received.plus(c!.receivedLater))} ${unit}`,
    });
  if (sug?.manquant.gt(0) && !reception.hasBackorder) {
    if (c!.invoiced === null && !billedInPennylane)
      out.push({ ...base, reason: "manquant", quantity: sug.manquant.toString(), unitPriceHt: price.toString() });
    else {
      // Part facturée sans être livrée : déjà réclamée en erreur de quantité, elle ne compte pas ici.
      const inPennylane = pl.match?.lines.find((m) => m.expected?.lineId === l.id)?.docQuantity ?? received;
      const free = D.min(sug.manquant, new D(l.quantity).minus(D.max(received, inPennylane)));
      if (free.gt(0))
        cleared.push({
          itemId: l.itemId,
          reason: "manquant",
          quantity: free,
          text: `${name} (${fmt(free)} ${unit})`,
        });
    }
  }
  // Prix payé : celui de la facture ALTAIR liée, sinon celui noté à la réception. Un arrondi de ligne n'est pas un écart.
  const kept = c ? received.plus(c.receivedLater) : received;
  const billed = c?.invoicedUnitPrice ? D.min(kept, c.invoiced!) : kept;
  const gap = c?.invoicedUnitPrice
    ? unitPriceGap(c.invoicedUnitPrice, price, c.invoiced, c.invoicedUnitPrice.times(c.invoiced!).toDecimalPlaces(2))
    : rprice.minus(price);
  // Facture Pennylane au prix commandé : le prix plus haut noté sur le bon n'a pas été payé.
  const settled =
    !c?.invoicedUnitPrice &&
    pl.match?.lines.some((m) => m.expected?.lineId === l.id && m.priceGap !== null && m.priceGap.lte(0));
  // Commandé à 0 € = commandé sans prix : aucun prix convenu, rien à réclamer (C03-290).
  if (billed.gt(0) && price.gt(0) && gap.gt(0) && !settled && !priceGapWithinTolerance(gap, price, tolerance)) {
    const claimed = claimablePriceGap(c?.invoicedUnitPrice ?? rprice, price, gap, billed);
    out.push({
      ...base,
      reason: "erreur_prix",
      quantity: billed.toString(),
      unitPriceHt: claimed.toString(),
      note: "",
      expectedUnitPriceHt: price.toString(),
      deliveredUnitPriceHt: price.plus(claimed).toString(),
    });
  }
  // Prix plus haut noté sur le bon, facture au prix commandé : rien n'a été payé en trop.
  if (rprice.gt(price) && (settled || (c?.invoicedUnitPrice && gap.lte(0))))
    cleared.push({ itemId: l.itemId, reason: "erreur_prix", quantity: null, text: name });
  if (received.gt(0))
    all.push({ ...base, reason: "abime", quantity: received.toString(), unitPriceHt: rprice.toString() });
}

type PaidOver = Matched & {
  doc: NonNullable<Matched["doc"]>;
  expected: NonNullable<Matched["expected"]>;
  docUnitPrice: D;
  docQuantity: D;
  priceGap: D;
};

/** Produit facturé dans Pennylane au-dessus du prix commandé, au-delà de la tolérance réglée. */
function paidOverOrdered(m: Matched): m is PaidOver {
  return (
    m.expected !== null &&
    m.docUnitPrice !== null &&
    m.docQuantity !== null &&
    m.docQuantity.gt(0) &&
    new D(m.expected.quantity).gt(0) &&
    m.priceGap !== null &&
    m.priceGap.gt(0) &&
    !m.priceWithinTolerance
  );
}

function priceClaim(m: PaidOver, ordered: D, ref: string) {
  // Au centime, sauf un produit à quelques centimes dont l'écart est plus petit : au dix-millième.
  const quantity = D.min(m.docQuantity, m.expected.quantity);
  const exact = claimablePriceGap(m.docUnitPrice, ordered, m.priceGap, quantity);
  const places = exact.decimalPlaces() > 2 || !exact.eq(m.priceGap) ? 4 : 2;
  const billed = m.docUnitPrice.toDecimalPlaces(places, D.ROUND_HALF_UP),
    agreed = ordered.toDecimalPlaces(places, D.ROUND_HALF_UP);
  return {
    reason: "erreur_prix" as const,
    quantity: quantity.toDecimalPlaces(4, D.ROUND_HALF_UP).toString(),
    unitPriceHt: billed.minus(agreed).toString(),
    expectedUnitPriceHt: agreed.toString(),
    deliveredUnitPriceHt: billed.toString(),
    note: `${ref} : ${billed.toString().replace(".", ",")} € au lieu de ${agreed.toString().replace(".", ",")} € commandé`,
  };
}

/** Écarts de prix et de quantité lus sur la facture Pennylane, sauf ceux déjà proposés dans `out`. */
function claimsOfInvoice(
  pl: OrderInvoice,
  lines: { line: OrderLine; name: string; unit: string; category: string }[],
  out: CreditSuggestion[],
  unitOf: (lineId: string, current: string) => string,
) {
  const fromPennylane: CreditSuggestion[] = [];
  if (!pl.match) return fromPennylane;
  const ref = `Facture Pennylane ${pl.invoice!.number ?? ""}`.trim();
  for (const m of pl.match.lines) {
    if (!m.expected || !m.doc) continue;
    const l = lines.find((x) => x.line.id === m.expected!.lineId)!;
    const unit = unitOf(l.line.id, l.unit);
    const base = { itemId: l.line.itemId, label: l.name, unit, category: l.category };
    const has = (reason: CreditReason) => out.some((x) => x.itemId === base.itemId && x.reason === reason);
    const ordered = new D(l.line.unitPriceHt);
    if (paidOverOrdered(m) && !has("erreur_prix")) fromPennylane.push({ ...base, ...priceClaim(m, ordered, ref) });
    if (m.quantityGap !== null && m.quantityGap.gt(0) && !has("erreur_quantite"))
      fromPennylane.push({
        ...base,
        reason: "erreur_quantite",
        quantity: m.quantityGap.toDecimalPlaces(4, D.ROUND_HALF_UP).toString(),
        unitPriceHt: (m.docUnitPrice ?? ordered).toDecimalPlaces(6, D.ROUND_HALF_UP).toString(),
        note: `${ref} : facturé ${fmt(m.docQuantity!)} ${unit}, reçu ${fmt(m.docQuantity!.minus(m.quantityGap))} ${unit}`,
      });
  }
  return fromPennylane;
}

/**
 * Lignes proposées depuis une réception (contrôle FIN-PURCH-007) : quantité facturée au-delà du reçu et de la tolérance
 * (erreur de quantité, au prix facturé), produits non livrés tant qu'aucune facture n'est connue (manquant, au prix commandé)
 * et prix supérieur au prix commandé (erreur de prix, sur la quantité livrée).
 * La facture, dès qu'elle est connue, fait foi (tour 20) : un produit ni livré ni facturé n'a rien coûté, il ne se réclame
 * pas (C03-176) ; le prix comparé est celui de la facture (C03-177) ; l'écart de prix porte sur la quantité livrée, la
 * quantité en trop étant déjà réclamée au prix facturé (C03-178) ; un prix dans la tolérance réglée ne se réclame pas (C03-179).
 */
export async function suggestionsFromOrder(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(orderId)) return null;
  const [o] = await dbx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, orderId), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
  if (!o || o.status !== "received") return null;
  // Hors du périmètre : rien à proposer, comme une pièce introuvable (la page tombait en erreur).
  if (!canAccessEstablishment(ctx, o.establishmentId)) return null;
  const lines = await dbx
    .select({
      line: schema.purchaseOrderLines,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      category: schema.purchaseItems.category,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(eq(schema.purchaseOrderLines.orderId, orderId))
    .orderBy(asc(schema.purchaseOrderLines.position));
  const reception = await receptionControlUnchecked(ctx, o, dbx);
  const controls = new Map(reception.lines.map((c) => [c.lineId, c]));
  const out: CreditSuggestion[] = [];
  const all: CreditSuggestion[] = [];
  const cleared: ClearedClaim[] = [];
  const pl = await orderInvoiceUnchecked(ctx, o, dbx);
  // Facture retrouvée par ressemblance : elle ne prouve un oubli que si au moins un produit de la commande y figure.
  const billedInPennylane = !!pl.match?.lines.some((m) => m.expected && m.doc);
  const tolerance = (await purchaseControlForUnchecked(ctx, [o.establishmentId], dbx)).get(
    o.establishmentId,
  )!.priceTolerancePct;
  /** Reçue en fûts avant le passage au litre : l'avoir se réclame dans l'unité de la livraison (CMD-335). */
  const unitOf = (lineId: string, current: string) => controls.get(lineId)?.unit ?? current;
  for (const { line: l, name, unit: current, category } of lines) {
    const unit = unitOf(l.id, current);
    const base = { itemId: l.itemId, label: name, unit, category, note: "" };
    claimsOfLine(
      l,
      base,
      { control: controls.get(l.id), reception, pl, billedInPennylane, tolerance },
      { out, cleared, all },
    );
  }
  // Facture Pennylane rapprochée (v0.99) : prix facturé au-dessus du prix commandé, quantité facturée au-delà du reçu,
  // seulement pour un produit qui n'a pas déjà la même proposition (jamais deux fois le même écart).
  const fromPennylane = claimsOfInvoice(pl, lines, out, unitOf);
  return {
    order: o,
    suggestions: [...out, ...fromPennylane],
    received: all,
    hasBackorder: reception.hasBackorder,
    /** Produits ni livrés ni facturés. */
    notBilled: cleared.filter((x) => x.reason === "manquant").map((x) => x.text),
    cleared,
    pennylane: pl.invoice ? { number: pl.invoice.number, added: fromPennylane.length } : null,
  };
}

/**
 * Lignes d'une demande encore ouverte que la facture, arrivée depuis, ne compte pas (C03-182) : une demande créée à la
 * réception réclame le manquant avant que la facture soit connue ; si le fournisseur ne l'a pas facturé, il ne doit rien.
 * Le montant est celui de ces lignes ; `all` = toute la demande est concernée. Lecture seule : la personne décide.
 */
export async function claimsNotBilled(
  ctx: AccessContext,
  r: NonNullable<Awaited<ReturnType<typeof getCreditRequest>>>,
  dbx: DB = defaultDb,
) {
  if (!r.order || !["open", "sent"].includes(r.req.status)) return null;
  const s = await suggestionsFromOrder(ctx, r.order.id, dbx);
  if (!s?.cleared.length) return null;
  // Quantité en partie facturée (9 kg pour 7 livrés, 10 commandés) : seule la part non facturée est sans objet.
  const lines = r.lines.flatMap(({ line: l }) => {
    const c = s.cleared.find((x) => x.itemId === l.itemId && x.reason === l.reason);
    if (!c) return [];
    const quantity = c.quantity ? D.min(c.quantity, l.quantity) : new D(l.quantity);
    return [{ label: l.label, amount: creditLineAmount(quantity.toString(), l.unitPriceHt) }];
  });
  if (!lines.length) return null;
  const amountHt = Money.sum(lines.map((l) => l.amount));
  return { labels: lines.map((l) => l.label), amountHt, all: Money.of(r.req.totalHt).sub(amountHt).isZero() };
}

/** Lignes d'une facture, proposées pour une demande d'avoir (l'utilisateur garde celles concernées). */
export async function suggestionsFromInvoice(ctx: AccessContext, invoiceId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(invoiceId)) return null;
  const [inv] = await dbx
    .select()
    .from(schema.purchaseInvoices)
    .where(
      and(eq(schema.purchaseInvoices.id, invoiceId), eq(schema.purchaseInvoices.organizationId, ctx.organizationId)),
    );
  if (!inv || inv.cancelledAt || inv.kind !== "invoice") return null;
  // Hors du périmètre : rien à proposer, comme une pièce introuvable (la page tombait en erreur).
  if (!canAccessEstablishment(ctx, inv.establishmentId)) return null;
  const lines = await dbx
    .select()
    .from(schema.purchaseInvoiceLines)
    .where(eq(schema.purchaseInvoiceLines.invoiceId, invoiceId))
    .orderBy(asc(schema.purchaseInvoiceLines.position));
  return {
    invoice: inv,
    received: lines.map((l): CreditSuggestion => ({
      itemId: l.itemId,
      label: l.label,
      unit: l.unit,
      category: l.category,
      reason: "abime",
      quantity: new D(l.quantity).toString(),
      unitPriceHt: new D(l.unitPriceHt).toString(),
      note: "",
    })),
  };
}

/** Texte pour un e-mail prérempli (mailto) : l'utilisateur l'envoie depuis sa messagerie. */
export function creditRequestEmailText(r: NonNullable<Awaited<ReturnType<typeof getCreditRequest>>>, orgName: string) {
  const fmt = (v: string) => new D(v).toDecimalPlaces(4).toString().replace(".", ",");
  const eur = (v: string) => Money.of(v).toFixed().replace(".", ",");
  // Un prix a toujours ses centimes (« 3,20 € », pas « 3,2 € »), et ses décimales de plus quand il en a.
  const price = (v: string) => (new D(v).decimalPlaces()! > 2 ? fmt(v) : eur(v));
  const ref = [
    r.order?.number ? `commande ${r.order.number}` : null,
    r.order?.deliveryNoteNumber ? `BL ${r.order.deliveryNoteNumber}` : null,
    r.invoice ? `facture ${r.invoice.number}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const lines = r.lines.map(({ line: l, supplierRef }) =>
    l.expectedUnitPriceHt && l.deliveredUnitPriceHt
      ? `- ${l.label}${supplierRef ? ` (réf. ${supplierRef})` : ""} : erreur de prix, prix convenu ${price(l.expectedUnitPriceHt)} € HT, prix facturé au BL ${price(l.deliveredUnitPriceHt)} € HT, différence ${price(l.unitPriceHt)} € × ${fmt(l.quantity)} ${l.unit} = ${eur(l.amountHt)} € HT${l.note ? ` (${l.note})` : ""}`
      : `- ${l.label}${supplierRef ? ` (réf. ${supplierRef})` : ""} : ${creditReasonLabel(l.reason).toLowerCase()}, ${fmt(l.quantity)} ${l.unit} × ${price(l.unitPriceHt)} € = ${eur(l.amountHt)} € HT${l.note ? ` (${l.note})` : ""}`,
  );
  return {
    subject: `Demande d'avoir ${r.req.number} — ${orgName}${ref ? ` — ${ref}` : ""}`,
    body: [
      `Bonjour,`,
      ``,
      `Nous vous remercions de bien vouloir nous adresser un avoir pour ${r.establishmentName}${ref ? ` (${ref})` : ""} :`,
      ``,
      ...lines,
      ``,
      `Total demandé : ${eur(r.req.totalHt)} € HT.`,
      supplierComment(r.req.comment) ? `Commentaire : ${r.req.comment}` : "",
      ``,
      `Cordialement,`,
    ]
      .filter((x, i, a) => x !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}

/** Demandes d'avoir rattachées à une commande ou à une facture (affichées sur leur fiche). */
export async function creditRequestsFor(
  ctx: AccessContext,
  ref: { orderId?: string; invoiceId?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const cond =
    ref.orderId && isUuid(ref.orderId)
      ? eq(schema.creditRequests.purchaseOrderId, ref.orderId)
      : ref.invoiceId && isUuid(ref.invoiceId)
        ? eq(schema.creditRequests.invoiceId, ref.invoiceId)
        : null;
  if (!cond) return [];
  return dbx
    .select({
      id: schema.creditRequests.id,
      number: schema.creditRequests.number,
      status: schema.creditRequests.status,
      totalHt: schema.creditRequests.totalHt,
    })
    .from(schema.creditRequests)
    .where(and(eq(schema.creditRequests.organizationId, ctx.organizationId), cond))
    .orderBy(asc(schema.creditRequests.createdAt));
}
