/**
 * Contrôle des commandes (lot Achats 3, 13/12/2026 : « pense comme un contrôleur de gestion, un contrôleur de commande, un
 * responsable des achats… ») : pour chaque commande de la période, côte à côte, la commande, le bon de livraison lu et la
 * facture fournisseur Pennylane (lecture seule), avec l'écart en euros, les avoirs demandés et obtenus.
 *
 * Rien n'est saisi ni figé : tout est recalculé à l'affichage à partir de `supplier-control.ts` (même rapprochement ligne à
 * ligne que la fiche commande). Pennylane reste la comptabilité officielle : ALTAIR lit ses factures, il n'y écrit jamais.
 * Une facture absente ou un bon non photographié s'affiche « Donnée manquante », jamais 0.
 *
 * Montants (HT, au centime, `Money`) :
 * - écart facture : somme des lignes facturées PLUS cher que dû (quantité reçue × prix commandé) ; une ligne facturée moins
 *   cher ne compense pas une ligne surfacturée (c'est ligne par ligne qu'on réclame un avoir) ;
 * - écart bon de livraison (tant que la facture n'est pas là) : lignes livrées plus cher que commandé ou non commandées ;
 * - à récupérer : écart des commandes sans demande d'avoir ni « vu et traité » ;
 * - avoirs en attente : demandes à envoyer ou envoyées depuis plus de `PENDING_CREDIT_DAYS` jours (toutes dates) ;
 * - argent récupéré : avoirs obtenus (demandes acceptées) soldés dans la période.
 */
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, type DocumentMatch, type Period } from "@/lib/finance";
import {
  deliveryNoteControlUnchecked,
  pennylaneInvoiceUnchecked,
  prefetchLatestScans,
  prefetchPennylaneInvoices,
  type PennylaneInvoiceState,
} from "@/lib/services/purchasing/supplier-control";

/** Une demande d'avoir sans réponse depuis plus de 7 jours est à relancer. */
export const PENDING_CREDIT_DAYS = 7;
/** Au-delà, la page invite à resserrer la période (chaque commande est rapprochée ligne à ligne). */
export const MAX_CONTROLLED_ORDERS = 300;

export type OrderControlStatus = "ecart" | "avoir" | "traite" | "a_completer" | "conforme";
export const ORDER_CONTROL_LABELS: Record<OrderControlStatus, string> = {
  ecart: "Écart à réclamer",
  avoir: "Avoir demandé",
  traite: "Écart traité",
  a_completer: "À compléter",
  conforme: "Conforme",
};

export interface OrderControlRow {
  orderId: string;
  orderNumber: string | null;
  establishmentId: string;
  establishmentName: string;
  supplierId: string;
  supplierName: string;
  /** Date de livraison (reçue, sinon prévue). */
  date: string;
  orderStatus: "sent" | "confirmed" | "received";
  orderedHt: Money;
  /** Null tant que la commande n'est pas réceptionnée. */
  receivedHt: Money | null;
  bl: {
    state: "absent" | "echec" | "lu";
    number: string | null;
    status: DocumentMatch["status"] | null;
    gapCount: number;
    gapHt: Money | null;
  };
  invoice: {
    state: PennylaneInvoiceState;
    id: string | null;
    number: string | null;
    date: string | null;
    amountTtc: Money | null;
    status: DocumentMatch["status"] | null;
    gapCount: number;
    gapHt: Money | null;
  };
  credits: { requestedHt: Money; creditedHt: Money; open: number };
  /** Montant en jeu retenu (facture si elle est rapprochée, sinon bon de livraison) ; null = rien à comparer. */
  gapHt: Money | null;
  gapSource: "facture" | "bon_de_livraison" | null;
  status: OrderControlStatus;
  /** Ce qui manque pour contrôler la commande, en clair. */
  missing: string[];
}

export interface PendingCredit {
  id: string;
  number: string;
  establishmentName: string;
  supplierName: string;
  orderId: string | null;
  orderNumber: string | null;
  status: "open" | "sent" | "partial";
  /** Montant encore attendu : demande moins avoirs déjà reçus. */
  totalHt: Money;
  since: string;
  days: number;
  reminders: number;
}

const parisDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const daysBetween = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));

/** Surfacturation ligne à ligne : somme des incidences positives seulement. */
export function overchargedHt(m: DocumentMatch): Money {
  return Money.sum(
    // Ligne sans écart signalé (prix dans la tolérance réglée, lot 2 de l'audit du 20/12) : rien à réclamer.
    m.lines.map((l) =>
      l.gaps.length && l.impactHt && !l.impactHt.isNegative() && !l.impactHt.isZero() ? l.impactHt : Money.zero(),
    ),
  );
}

/** Statut d'une commande à partir de ses documents (fonction pure, testée seule). */
export function controlStatus(
  r: Pick<OrderControlRow, "orderStatus" | "bl" | "invoice" | "credits"> & { acknowledged: boolean },
): { status: OrderControlStatus; missing: string[] } {
  const missing: string[] = [];
  if (r.bl.state === "absent") missing.push("bon de livraison non photographié");
  if (r.bl.state === "echec") missing.push("bon de livraison illisible, à reprendre en photo");
  if (r.orderStatus !== "received") missing.push("réception à valider");
  if (r.invoice.state === "non_connecte") missing.push("Pennylane non connecté");
  else if (r.invoice.state === "aucune_facture") missing.push("facture pas encore dans Pennylane");
  else if (r.invoice.state === "lignes_absentes") missing.push("facture Pennylane sans détail des lignes");
  // Facture conforme à la réception : l'écart du bon de livraison n'a rien coûté, il n'y a rien à réclamer (C03-004).
  const gap = r.invoice.status === "ecart" || (r.invoice.status !== "ok" && r.bl.status === "ecart");
  if (gap) {
    if (r.credits.open > 0 || !r.credits.creditedHt.isZero())
      return { status: r.credits.open > 0 ? "avoir" : "traite", missing };
    return { status: r.acknowledged ? "traite" : "ecart", missing };
  }
  const invoiceOk = r.invoice.status === "ok";
  return {
    status:
      // Audit ChatGPT OPS-17 (v0.563) : « Conforme » exige aussi un bon de livraison lu et comparé.
      invoiceOk &&
      r.orderStatus === "received" &&
      r.bl.state === "lu" &&
      r.bl.status !== null &&
      r.bl.status !== "a_verifier" &&
      r.invoice.status !== "a_verifier"
        ? "conforme"
        : "a_completer",
    missing,
  };
}

/**
 * Commandes envoyées, confirmées ou reçues livrées (ou attendues) dans la période, chacune avec commande, bon de livraison
 * et facture Pennylane côte à côte. `truncated` : plus de `MAX_CONTROLLED_ORDERS` commandes, les plus récentes sont gardées.
 */
export async function orderControlBoard(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { supplierId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return { rows: [] as OrderControlRow[], truncated: false };
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    C = schema.creditRequests;
  const day = sql<string>`coalesce(${O.receivedDate}, ${O.expectedDate})`;
  const orders = await dbx
    .select({ order: O, supplierName: schema.suppliers.name, establishmentName: schema.establishments.name })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, scope),
        inArray(O.status, ["sent", "confirmed", "received"]),
        sql`${day} >= ${period.from}`,
        sql`${day} <= ${period.to}`,
        opts.supplierId ? eq(O.supplierId, opts.supplierId) : undefined,
      ),
    )
    .orderBy(desc(day), desc(O.createdAt))
    .limit(MAX_CONTROLLED_ORDERS + 1);
  const truncated = orders.length > MAX_CONTROLLED_ORDERS;
  const list = orders.slice(0, MAX_CONTROLLED_ORDERS);
  const ids = list.map((r) => r.order.id);
  const lines = ids.length
    ? await dbx
        .select({
          orderId: L.orderId,
          quantity: L.quantity,
          unitPriceHt: L.unitPriceHt,
          receivedQuantity: L.receivedQuantity,
          receivedUnitPriceHt: L.receivedUnitPriceHt,
        })
        .from(L)
        .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.orderId, ids)))
    : [];
  const credits = ids.length
    ? await dbx
        .select({ orderId: C.purchaseOrderId, status: C.status, totalHt: C.totalHt, creditedHt: C.creditedHt })
        .from(C)
        .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.purchaseOrderId, ids)))
    : [];

  // Facture Pennylane de chaque commande ; une même facture n'est rattachée qu'à une commande (la reçue, puis la plus
  // proche en date) : les autres commandes du même fournisseur restent « facture pas encore dans Pennylane ».
  const invoices = new Map<string, Awaited<ReturnType<typeof pennylaneInvoiceUnchecked>>>();
  const owner = new Map<string, { orderId: string; received: boolean; dist: number }>();
  // Audit Finance F-22 + test de charge 20 restaurants (v0.468) : factures, lignes attendues et bons de livraison lus une fois pour tout le tableau.
  const [pre, scans] = await Promise.all([
    prefetchPennylaneInvoices(
      ctx,
      list.map((x) => x.order),
      dbx,
    ),
    prefetchLatestScans(ctx, ids, dbx),
  ]);
  for (const { order: o } of list) {
    const pl = await pennylaneInvoiceUnchecked(ctx, o, dbx, pre);
    invoices.set(o.id, pl);
    if (!pl.invoice) continue;
    const cand = {
      orderId: o.id,
      received: o.status === "received",
      dist: Math.abs(Date.parse(pl.invoice.date ?? o.expectedDate) - Date.parse(o.receivedDate ?? o.expectedDate)),
    };
    const cur = owner.get(pl.invoice.id);
    if (!cur || (cand.received && !cur.received) || (cand.received === cur.received && cand.dist < cur.dist))
      owner.set(pl.invoice.id, cand);
  }

  const rows: OrderControlRow[] = [];
  for (const { order: o, supplierName, establishmentName } of list) {
    const own = lines.filter((l) => l.orderId === o.id);
    const orderedHt = Money.sum(own.map((l) => Money.of(l.quantity).mul(l.unitPriceHt).round()));
    const receivedHt =
      o.status === "received"
        ? Money.sum(
            own.map((l) =>
              Money.of(l.receivedQuantity ?? "0")
                .mul(l.receivedUnitPriceHt ?? l.unitPriceHt)
                .round(),
            ),
          )
        : null;
    const c = credits.filter((x) => x.orderId === o.id && x.status !== "cancelled" && x.status !== "refused");
    const cr = {
      requestedHt: Money.sum(c.map((x) => Money.of(x.totalHt))),
      creditedHt: Money.sum(
        c
          .filter((x) => (x.status === "accepted" || x.status === "partial") && x.creditedHt)
          .map((x) => Money.of(x.creditedHt!)),
      ),
      // Avoir partiel reçu : le litige reste ouvert tant que le reste n'est pas récupéré ou abandonné.
      open: c.filter((x) => x.status === "open" || x.status === "sent" || x.status === "partial").length,
    };
    const blc = await deliveryNoteControlUnchecked(ctx, o, dbx, { scans, expected: pre.expected });
    const bl: OrderControlRow["bl"] = {
      state: !blc.scan ? "absent" : blc.scan.status === "lu" && blc.match ? "lu" : "echec",
      number: blc.scan?.extracted?.number ?? null,
      status: blc.match?.status ?? null,
      gapCount: blc.match?.gapCount ?? 0,
      gapHt: blc.match ? overchargedHt(blc.match) : null,
    };
    // La facture se compare aux quantités reçues : avant réception, seule la présence de la facture compte.
    const found = invoices.get(o.id)!;
    const pl =
      found.invoice && owner.get(found.invoice.id)?.orderId !== o.id
        ? { state: "aucune_facture" as PennylaneInvoiceState, invoice: null, match: null, how: null }
        : found;
    const compared = pl.match && o.status === "received" ? pl.match : null;
    const invoice: OrderControlRow["invoice"] = {
      state: pl.state,
      id: pl.invoice?.id ?? null,
      number: pl.invoice?.number ?? null,
      date: pl.invoice?.date ?? null,
      amountTtc: pl.invoice?.amount ? Money.of(pl.invoice.amount) : null,
      status: compared?.status ?? null,
      gapCount: compared?.gapCount ?? 0,
      gapHt: compared ? overchargedHt(compared) : null,
    };
    const { status, missing } = controlStatus({
      orderStatus: o.status as OrderControlRow["orderStatus"],
      bl,
      invoice,
      credits: cr,
      acknowledged: !!o.supplierGapsAckAt,
    });
    const gapSource = invoice.gapHt ? ("facture" as const) : bl.gapHt ? ("bon_de_livraison" as const) : null;
    rows.push({
      orderId: o.id,
      orderNumber: o.number,
      establishmentId: o.establishmentId,
      establishmentName,
      supplierId: o.supplierId,
      supplierName,
      date: o.receivedDate ?? o.expectedDate,
      orderStatus: o.status as OrderControlRow["orderStatus"],
      orderedHt,
      receivedHt,
      bl,
      invoice,
      credits: cr,
      gapHt: gapSource === "facture" ? invoice.gapHt : gapSource === "bon_de_livraison" ? bl.gapHt : null,
      gapSource,
      status,
      missing,
    });
  }
  return { rows, truncated };
}

/** Demandes d'avoir à envoyer ou envoyées sans réponse depuis plus de `days` jours (toutes périodes), la plus ancienne d'abord. */
export async function pendingCredits(
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string = parisDate(new Date()),
  dbx: DB = defaultDb,
  days = PENDING_CREDIT_DAYS,
): Promise<PendingCredit[]> {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const C = schema.creditRequests;
  const rows = await dbx
    .select({
      r: C,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      orderNumber: schema.purchaseOrders.number,
    })
    .from(C)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, C.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, C.establishmentId))
    .leftJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, C.purchaseOrderId))
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, scope),
        inArray(C.status, ["open", "sent", "partial"]),
      ),
    );
  // Avoir partiel reçu (C03-005) : le reste se relance comme une demande sans réponse, compté depuis le dernier avoir reçu.
  const partial = rows.filter((x) => x.r.status === "partial").map((x) => x.r.id);
  const R = schema.creditRequestReceipts;
  const receipts = partial.length
    ? await dbx
        .select({ id: R.requestId, amountHt: R.amountHt, createdAt: R.createdAt })
        .from(R)
        .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.requestId, partial), isNull(R.cancelledAt)))
    : [];
  return rows
    .map(({ r, supplierName, establishmentName, orderNumber }) => {
      const got = receipts.filter((x) => x.id === r.id);
      const last = [r.lastRemindedAt ?? r.sentAt, ...got.map((x) => x.createdAt)]
        .filter((d): d is Date => !!d)
        .sort((a, b) => b.getTime() - a.getTime())[0];
      const since = r.status !== "open" && last ? parisDate(last) : r.requestDate;
      return {
        id: r.id,
        number: r.number,
        establishmentName,
        supplierName,
        orderId: r.purchaseOrderId,
        orderNumber,
        status: r.status as PendingCredit["status"],
        totalHt: Money.of(r.totalHt).sub(Money.sum(got.map((x) => Money.of(x.amountHt)))),
        since,
        days: daysBetween(since, asOf),
        reminders: r.reminderCount,
      };
    })
    .filter((x) => x.days > days)
    .sort((a, b) => b.days - a.days);
}

/**
 * Argent récupéré dans la période : avoirs reçus du fournisseur (datés de la période, non annulés), y compris les avoirs
 * partiels (audit Achats du 20/12/2026, AV-04). Chaque avoir compte une fois, à sa date : jamais le montant demandé,
 * jamais deux fois le même avoir.
 */
export async function recoveredCredits(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return { total: Money.zero(), count: 0 };
  const C = schema.creditRequests,
    R = schema.creditRequestReceipts;
  const rows = await dbx
    .select({ amountHt: R.amountHt, requestId: R.requestId })
    .from(R)
    .innerJoin(C, eq(C.id, R.requestId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(C.establishmentId, scope),
        isNull(R.cancelledAt),
        gte(R.creditNoteDate, period.from),
        lte(R.creditNoteDate, period.to),
      ),
    );
  return { total: Money.sum(rows.map((r) => Money.of(r.amountHt))), count: new Set(rows.map((r) => r.requestId)).size };
}

/** Totaux de la page : à récupérer (écarts sans demande ni traitement), demandé, nombre de commandes par statut. */
export function boardTotals(rows: readonly OrderControlRow[]) {
  const count = (s: OrderControlStatus) => rows.filter((r) => r.status === s).length;
  return {
    toRecover: Money.sum(rows.filter((r) => r.status === "ecart" && r.gapHt).map((r) => r.gapHt!)),
    orderedHt: Money.sum(rows.map((r) => r.orderedHt)),
    counts: {
      ecart: count("ecart"),
      avoir: count("avoir"),
      traite: count("traite"),
      a_completer: count("a_completer"),
      conforme: count("conforme"),
    },
  };
}
