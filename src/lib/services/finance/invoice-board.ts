/**
 * Finance lot 1 (v0.451, carte de Jonas du 14/12/2026 « Tous les lots 0 à 6 ») : chaque facture fournisseur Pennylane de
 * la période reliée à sa commande et à son bon de livraison, sans rien saisir.
 *
 * Le rapprochement ligne à ligne est celui du contrôle des commandes (`order-control.ts`, `supplier-control.ts`) : cette
 * page le lit du côté des factures. Une facture peut être :
 * - conforme : lignes = prix commandés × quantités reçues ;
 * - écart : surfacturation (lignes plus chères que dû) et/ou frais de port alors que le franco est atteint ;
 * - avoir demandé / traité : l'écart a déjà une demande d'avoir, ou a été marqué « vu et traité » ;
 * - à vérifier : commande trouvée mais facture sans lignes lisibles, ou commande pas encore réceptionnée ;
 * - sans commande : aucune commande ALTAIR ne correspond (achat hors ALTAIR, ou facture d'un autre fournisseur) ;
 * - doublon : même numéro chez le même fournisseur (la plus récente est signalée). Un même montant ne suffit pas (F-05).
 *
 * Lecture seule : Pennylane reste la comptabilité officielle, ALTAIR n'y écrit rien. Montants au centime (`Money`).
 */
import { and, eq, gt, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, labelSimilarity, normalizeLabel, type Period } from "@/lib/finance";
import { orderControlBoard, type OrderControlRow } from "@/lib/services/purchasing/order-control";

export type InvoiceState = "ecart" | "doublon" | "sans_commande" | "a_verifier" | "avoir" | "traite" | "conforme";
export const INVOICE_STATE_LABELS: Record<InvoiceState, string> = {
  ecart: "Écart",
  doublon: "Doublon ?",
  sans_commande: "Sans commande",
  a_verifier: "À vérifier",
  avoir: "Avoir demandé",
  traite: "Traité",
  conforme: "Conforme",
};
/** Ordre d'affichage : ce qui demande une action d'abord. */
export const INVOICE_STATE_ORDER: InvoiceState[] = [
  "ecart",
  "doublon",
  "sans_commande",
  "a_verifier",
  "avoir",
  "traite",
  "conforme",
];

export interface BoardInvoice {
  id: string;
  establishmentId: string;
  number: string | null;
  supplier: string | null;
  date: string | null;
  amountTtc: Money | null;
  deliveryFeeHt: Money | null;
  fileSource: string | null;
  /** État de facturation électronique lu dans Pennylane (« disputed » après une contestation, lot 6). */
  eInvoiceStatus?: string | null;
  /** Facture électronique reçue par Pennylane (objet e_invoicing présent) : seule contestable par l'API (F-06). */
  eInvoice?: boolean;
  /** Déjà payée dans Pennylane : c'est elle l'originale d'un doublon, même plus récente (C19-091). */
  paid?: boolean;
}
export interface InvoiceRow extends BoardInvoice {
  state: InvoiceState;
  /** Montant à récupérer (HT) : surfacturation + frais de port injustifiés ; null si rien à comparer. */
  gapHt: Money | null;
  /** Raison courte, une ligne. */
  reason: string | null;
  order: { id: string; number: string | null; date: string; orderedHt: Money } | null;
  duplicateOf: string | null;
}

const key = (s: string | null) => normalizeLabel(s ?? "").replace(/ /g, "");
const sameSupplier = (a: string | null, b: string | null) =>
  !!a && !!b && (key(a) === key(b) || labelSimilarity(a, b) >= 0.8);

/** Un même numéro au-delà de cette distance est une numérotation qui recommence (chaque année), pas un doublon. */
const DUPLICATE_DAYS = 300;

/** Doublons possibles : pour chaque facture signalée, l'id de l'originale (celle déjà payée, sinon la plus ancienne). Pure. */
export function findDuplicates(invoices: readonly BoardInvoice[]): Map<string, string> {
  const out = new Map<string, string>();
  const sorted = [...invoices].sort(
    (a, b) =>
      Number(b.paid ?? false) - Number(a.paid ?? false) ||
      (a.date ?? "").localeCompare(b.date ?? "") ||
      a.id.localeCompare(b.id),
  );
  // Audit Finance F-05 : seul le même numéro fait un doublon. Un même montant revient chaque jour chez le boulanger ou pour
  // un abonnement : il ne bloque jamais une facture. Regroupées par numéro : la ressemblance des noms de fournisseur, lente,
  // n'est calculée qu'entre factures de même numéro. Un numéro sans lettre ni chiffre (« - ») n'est pas un numéro.
  const originals = new Map<string, BoardInvoice[]>();
  for (const b of sorted) {
    const number = key(b.number);
    if (!number) continue;
    const id = `${b.establishmentId}|${number}`;
    const same = originals.get(id) ?? [];
    const first = same.find((a) => sameSupplier(a.supplier, b.supplier));
    if (first) out.set(b.id, first.id);
    else originals.set(id, [...same, b]);
  }
  return out;
}

/** Frais de port facturés alors que la commande atteint le franco du fournisseur (en euros). Pure. */
export function unjustifiedFee(fee: Money | null, orderedHt: Money | null, minOrderHt: Money | null): Money | null {
  if (!fee || fee.isZero() || fee.isNegative() || !orderedHt || !minOrderHt || minOrderHt.isZero()) return null;
  return orderedHt.compare(minOrderHt) >= 0 ? fee : null;
}

/** État d'une facture à partir de sa commande rapprochée (fonction pure, testée seule). */
export function classifyInvoice(
  inv: BoardInvoice,
  row: OrderControlRow | null,
  minOrderHt: Money | null,
  duplicateOf: string | null,
): Omit<InvoiceRow, keyof BoardInvoice> {
  const order = row ? { id: row.orderId, number: row.orderNumber, date: row.date, orderedHt: row.orderedHt } : null;
  if (duplicateOf) return { state: "doublon", gapHt: null, reason: "Même numéro déjà reçu", order, duplicateOf };
  if (!row)
    return { state: "sans_commande", gapHt: null, reason: "Aucune commande ALTAIR", order: null, duplicateOf: null };
  const fee = unjustifiedFee(inv.deliveryFeeHt, row.orderedHt, minOrderHt);
  const over = row.invoice.gapHt && !row.invoice.gapHt.isZero() ? row.invoice.gapHt : null;
  const gap = over && fee ? over.add(fee) : (over ?? fee);
  if (row.status === "avoir") return { state: "avoir", gapHt: gap, reason: "Avoir demandé", order, duplicateOf: null };
  if (row.status === "traite") return { state: "traite", gapHt: gap, reason: null, order, duplicateOf: null };
  if (gap) {
    const why = [over ? "prix ou quantités" : null, fee ? "frais de port malgré le franco" : null]
      .filter(Boolean)
      .join(" + ");
    return { state: "ecart", gapHt: gap, reason: why.charAt(0).toUpperCase() + why.slice(1), order, duplicateOf: null };
  }
  // La facture elle-même est conforme dès qu'elle concorde avec la commande reçue ; le bon de livraison manquant rend le
  // dossier de commande « À compléter » (audit ChatGPT OPS-17), pas la facture.
  if (row.status === "conforme" || (row.orderStatus === "received" && row.invoice.status === "ok"))
    return { state: "conforme", gapHt: null, reason: null, order, duplicateOf: null };
  const reason =
    row.orderStatus !== "received"
      ? "Réception à valider"
      : row.invoice.state === "lignes_absentes"
        ? inv.fileSource === "illisible"
          ? "Facture scannée, lignes illisibles"
          : "Lignes de la facture pas encore lues"
        : row.missing[0]
          ? row.missing[0].charAt(0).toUpperCase() + row.missing[0].slice(1)
          : "À vérifier";
  return { state: "a_verifier", gapHt: null, reason, order, duplicateOf: null };
}

/**
 * Factures de même numéro hors de la période (C19-091). Un doublon arrive souvent le mois suivant, quand la première
 * facture est déjà payée : cherché dans la seule période, il restait « bon à payer ».
 */
async function sameNumberOutside(
  ctx: AccessContext,
  scope: string[],
  period: Period,
  invoices: readonly BoardInvoice[],
  dbx: DB,
): Promise<BoardInvoice[]> {
  const numbers = [...new Set(invoices.map((i) => key(i.number)).filter(Boolean))];
  if (!numbers.length) return [];
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({
      id: R.id,
      establishmentId: R.establishmentId,
      number: R.number,
      supplier: R.thirdParty,
      label: R.label,
      date: R.date,
      amount: R.amount,
      paymentStatus: R.paymentStatus,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, scope),
        eq(R.kind, "supplier_invoice"),
        gte(R.date, addDays(period.from, -DUPLICATE_DAYS)),
        lte(R.date, addDays(period.to, DUPLICATE_DAYS)),
        or(lt(R.date, period.from), gt(R.date, period.to)),
        inArray(sql`lower(regexp_replace(${R.number}, '[^A-Za-z0-9]', '', 'g'))`, numbers),
        sql`${R.raw}->>'archived_at' IS NULL`,
      ),
    );
  return rows
    .filter((r) => !r.amount || !Money.of(r.amount).isNegative())
    .map((r) => ({
      id: r.id,
      establishmentId: r.establishmentId,
      number: r.number,
      supplier: r.supplier ?? r.label,
      date: r.date,
      amountTtc: r.amount ? Money.of(r.amount) : null,
      deliveryFeeHt: null,
      fileSource: null,
      paid: r.paymentStatus === "paid",
    }));
}

/**
 * Factures fournisseurs Pennylane de la période, chacune reliée à sa commande. Droits : « finance.view » et
 * « purchases.view » ; chaque établissement filtré par les droits de la personne.
 */
export async function invoiceBoard(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return { rows: [] as InvoiceRow[], truncated: false };
  const R = schema.pennylaneRecords;
  const records = await dbx
    .select({
      id: R.id,
      establishmentId: R.establishmentId,
      number: R.number,
      supplier: R.thirdParty,
      label: R.label,
      date: R.date,
      amount: R.amount,
      deliveryFeeHt: R.deliveryFeeHt,
      fileSource: R.fileSource,
      eInvoiceStatus: sql<string | null>`${R.raw}->'e_invoicing'->>'status'`,
      paymentStatus: R.paymentStatus,
      eInvoice: sql<boolean>`coalesce(jsonb_typeof(${R.raw}->'e_invoicing') = 'object', false)`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, scope),
        eq(R.kind, "supplier_invoice"),
        gte(R.date, period.from),
        lte(R.date, period.to),
        sql`${R.raw}->>'archived_at' IS NULL`,
      ),
    );
  // Les avoirs (montant négatif) ne sont pas des factures à contrôler.
  const invoices: BoardInvoice[] = records
    .filter((r) => !r.amount || !Money.of(r.amount).isNegative())
    .map((r) => ({
      id: r.id,
      establishmentId: r.establishmentId,
      number: r.number,
      supplier: r.supplier ?? r.label,
      date: r.date,
      amountTtc: r.amount ? Money.of(r.amount) : null,
      deliveryFeeHt: r.deliveryFeeHt ? Money.of(r.deliveryFeeHt) : null,
      fileSource: r.fileSource,
      eInvoiceStatus: r.eInvoiceStatus,
      eInvoice: r.eInvoice,
      paid: r.paymentStatus === "paid",
    }));
  // Commandes livrées un peu avant la période ou après (une facture arrive jusqu'à 45 jours après la livraison).
  const board = await orderControlBoard(
    ctx,
    scope,
    { from: addDays(period.from, -45), to: addDays(period.to, 7) },
    {},
    dbx,
  );
  const byInvoice = new Map(board.rows.filter((r) => r.invoice.id).map((r) => [r.invoice.id!, r] as const));
  const supplierIds = [...new Set(board.rows.map((r) => r.supplierId))];
  const minOrder = new Map(
    (supplierIds.length
      ? await dbx
          .select({ id: schema.suppliers.id, min: schema.suppliers.minOrderHt })
          .from(schema.suppliers)
          .where(
            and(eq(schema.suppliers.organizationId, ctx.organizationId), inArray(schema.suppliers.id, supplierIds)),
          )
      : []
    ).map((s) => [s.id, s.min ? Money.of(s.min) : null] as const),
  );
  const dups = findDuplicates([...invoices, ...(await sameNumberOutside(ctx, scope, period, invoices, dbx))]);
  const rows = invoices
    .map((inv): InvoiceRow => {
      const row = byInvoice.get(inv.id) ?? null;
      return {
        ...inv,
        ...classifyInvoice(inv, row, row ? (minOrder.get(row.supplierId) ?? null) : null, dups.get(inv.id) ?? null),
      };
    })
    .sort(
      (a, b) =>
        INVOICE_STATE_ORDER.indexOf(a.state) - INVOICE_STATE_ORDER.indexOf(b.state) ||
        (b.date ?? "").localeCompare(a.date ?? ""),
    );
  return { rows, truncated: board.truncated };
}

/** Tuiles du haut : à récupérer, écarts, sans commande, conformes. */
export function invoiceTotals(rows: readonly InvoiceRow[]) {
  const n = (s: InvoiceState) => rows.filter((r) => r.state === s).length;
  return {
    toRecover: Money.sum(rows.filter((r) => r.state === "ecart" && r.gapHt).map((r) => r.gapHt!)),
    ecart: n("ecart") + n("doublon"),
    sansCommande: n("sans_commande"),
    aVerifier: n("a_verifier"),
    conforme: n("conforme"),
    total: rows.length,
  };
}
