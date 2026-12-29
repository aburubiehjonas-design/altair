import { unpricedLines } from "@/lib/purchasing/unpriced-note";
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
import { anyUuid } from "@/lib/db/uuid-list";
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { groupBy } from "@/lib/cache/memo";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, gapsLeftByInvoice, overchargedHt, type DocumentMatch, type Period } from "@/lib/finance";
import { INVOICE_WINDOW } from "@/lib/services/purchasing/supplier-control-commun";
import { deliveryNoteControlUnchecked, prefetchLatestScans } from "@/lib/services/purchasing/supplier-control";
import { invoiceGapsAcknowledged, noteGapsAcknowledged } from "@/lib/services/purchasing/supplier-control-ecarts";
import {
  invoicesOfPeriodUnchecked,
  prefetchPennylaneInvoices,
  type PennylaneInvoiceState,
} from "@/lib/services/purchasing/supplier-control-factures";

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
  /** Produits au prix inconnu, à la commande puis à la réception : hors des montants. */
  unpriced: { ordered: number; received: number };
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
  // Demande d'avoir en cours sans document comparé (C03-036) : le litige est ouvert, la commande n'est pas « à compléter ».
  if (r.credits.open > 0) return { status: "avoir", missing };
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
): Promise<OrderControlBoard> {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return { rows: [], truncated: false };
  const read = () => boardUncached(ctx, scope, period, opts, dbx);
  if (dbx !== defaultDb) return read();
  const org = ctx.organizationId,
    R = schema.pennylaneRecords,
    C = schema.integrationConnections;
  return KEPT_BOARDS.lire(
    `${org}|${[...scope].sort().join()}|${period.from}|${period.to}|${opts.supplierId ?? ""}`,
    () =>
      empreinteDe(dbx, [
        { suivie: "purchase_orders", org, scopes: scope },
        { suivie: "purchase_order_lines", org },
        { suivie: "purchase_invoices", org },
        { suivie: "purchase_invoice_lines", org },
        { suivie: "suppliers", org },
        // Les factures cherchées débordent la période : livraisons voisines (CMD-320), puis fenêtre de chacune.
        {
          table: R,
          where: and(
            eq(R.organizationId, org),
            inArray(R.establishmentId, scope),
            eq(R.kind, "supplier_invoice"),
            gte(R.date, addDays(period.from, -MARGE_FACTURES)),
            lte(R.date, addDays(period.to, MARGE_FACTURES)),
          ),
        },
        { table: C, where: and(eq(C.organizationId, org), eq(C.provider, "pennylane")) },
        // Le changement d'unité lu dans le journal marque aussi l'article (`unit_converted_at`).
        ...[
          schema.purchaseItems,
          schema.supplierOffers,
          schema.creditRequests,
          schema.deliveryNoteScans,
          schema.purchaseControlSettings,
          schema.establishments,
        ].map((table) => ({ table, where: eq(table.organizationId, org) })),
      ]),
    read,
  );
}

export interface OrderControlBoard {
  readonly rows: readonly OrderControlRow[];
  readonly truncated: boolean;
}
/** Tableaux gardés tant qu'aucun achat n'a changé (C10-130) : l'accueil rapprochait un mois de commandes à chaque ouverture. */
const KEPT_BOARDS = new LectureGardee<OrderControlBoard>((v) => v.rows.length * 5);
/** Jours lus au plus de part et d'autre de la période : deux fois la fenêtre d'une facture, et une troisième par prudence. */
const MARGE_FACTURES = 3 * (INVOICE_WINDOW.before + INVOICE_WINDOW.after);

/** Avoirs demandés et reçus d'une commande, sans ceux annulés ou refusés. */
function creditTotals(
  credits: { status: string; totalHt: string; creditedHt: string | null }[],
): OrderControlRow["credits"] {
  const c = credits.filter((x) => x.status !== "cancelled" && x.status !== "refused");
  return {
    requestedHt: Money.sum(c.map((x) => Money.of(x.totalHt))),
    creditedHt: Money.sum(
      c
        .filter((x) => (x.status === "accepted" || x.status === "partial") && x.creditedHt)
        .map((x) => Money.of(x.creditedHt!)),
    ),
    // Avoir partiel reçu : le litige reste ouvert tant que le reste n'est pas récupéré ou abandonné.
    open: c.filter((x) => x.status === "open" || x.status === "sent" || x.status === "partial").length,
  };
}

function invoiceCell(
  pl: NonNullable<Awaited<ReturnType<typeof invoicesOfPeriodUnchecked>> extends Map<string, infer V> ? V : never>,
  compared: Parameters<typeof overchargedHt>[0] | null,
): OrderControlRow["invoice"] {
  return {
    state: pl.state,
    id: pl.invoice?.id ?? null,
    number: pl.invoice?.number ?? null,
    date: pl.invoice?.date ?? null,
    amountTtc: pl.invoice?.amount ? Money.of(pl.invoice.amount) : null,
    status: compared?.status ?? null,
    gapCount: compared?.gapCount ?? 0,
    gapHt: compared ? overchargedHt(compared) : null,
  };
}

async function boardUncached(
  ctx: AccessContext,
  scope: string[],
  period: Period,
  opts: { supplierId?: string },
  dbx: DB,
): Promise<OrderControlBoard> {
  const O = schema.purchaseOrders,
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
  const credits = ids.length
    ? await dbx
        .select({ orderId: C.purchaseOrderId, status: C.status, totalHt: C.totalHt, creditedHt: C.creditedHt })
        .from(C)
        .where(and(eq(C.organizationId, ctx.organizationId), anyUuid(C.purchaseOrderId, ids)))
    : [];

  // Audit Finance F-22 + test de charge 20 restaurants (v0.468) : factures, lignes attendues et bons de livraison lus une fois pour tout le tableau.
  const [pre, scans] = await Promise.all([
    prefetchPennylaneInvoices(
      ctx,
      list.map((x) => x.order),
      dbx,
    ),
    prefetchLatestScans(ctx, ids, dbx),
  ]);
  const invoices = await invoicesOfPeriodUnchecked(
    ctx,
    list.map((x) => x.order),
    dbx,
    pre,
  );

  // Les lignes viennent du même relevé que le rapprochement : elles étaient lues deux fois (audit vitesse, lot 4).
  const creditsByOrder = groupBy(credits, (x) => x.orderId ?? "");
  const rows: OrderControlRow[] = [];
  for (const { order: o, supplierName, establishmentName } of list) {
    const own = (pre.expected.lines.get(o.id) ?? []).map((l) => l.line);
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
    const cr = creditTotals(creditsByOrder.get(o.id) ?? []);
    const blc = await deliveryNoteControlUnchecked(ctx, o, dbx, { scans, expected: pre.expected });
    const bl: OrderControlRow["bl"] = {
      state: !blc.scan ? "absent" : blc.scan.status === "lu" && blc.match ? "lu" : "echec",
      number: blc.scan?.extracted?.number ?? null,
      status: blc.match?.status ?? null,
      gapCount: blc.match?.gapCount ?? 0,
      gapHt: blc.match ? overchargedHt(blc.match) : null,
    };
    // La facture se compare aux quantités reçues : avant réception, seule la présence de la facture compte.
    const pl = invoices.get(o.id)!;
    const compared = pl.match && o.status === "received" ? pl.match : null;
    const invoice = invoiceCell(pl, compared);
    const left = blc.match && gapsLeftByInvoice(blc.match, compared);
    const { status, missing } = controlStatus({
      orderStatus: o.status as OrderControlRow["orderStatus"],
      bl: { ...bl, status: left?.status ?? null },
      invoice,
      credits: cr,
      // Même document que celui qui fait l'écart (`controlStatus`) : la facture si elle est comparée, sinon le bon.
      acknowledged:
        invoice.status === "ecart" ? invoiceGapsAcknowledged(o, pl.invoice) : noteGapsAcknowledged(o, blc.scan),
    });
    // Facture « à vérifier » : le montant vient du bon de livraison, comme le statut. Il restait à 0 € « à réclamer » (CMD-359).
    const noteGapHt =
      left && (!compared || (invoice.status === "a_verifier" && left.status === "ecart")) ? overchargedHt(left) : null;
    const gapSource = noteGapHt ? ("bon_de_livraison" as const) : invoice.gapHt ? ("facture" as const) : null;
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
      unpriced: { ordered: unpricedLines(own, false), received: unpricedLines(own, true) },
      receivedHt,
      bl,
      invoice,
      credits: cr,
      gapHt: noteGapHt ?? invoice.gapHt,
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
