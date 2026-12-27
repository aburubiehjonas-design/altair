/** Trésorerie : transactions lues, classées et rapprochées des factures et des ventes ; les 90 derniers jours sont affichés. */

import { and, asc, eq, gte, isNull, sql } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import {
  classifyTransaction,
  indexInvoices,
  matchTransaction,
  quotesInvoice,
  type InvoiceCandidate,
  type SalesDay,
  type TxMatch,
} from "@/lib/bank/cash-rules";
import { addDays } from "@/lib/reservations/rules";
import { listRules } from "@/lib/services/finance/bank";
import {
  type Rec,
  txCategories,
  type Synced,
  type CashScope,
  type CashTx,
} from "@/lib/services/finance/cash-position-commun";

/** Factures saisies dans ALTAIR et pas encore réglées : lues seulement quand Pennylane ne donne pas les siennes. */
export async function altairOpenInvoices({ ctx, establishmentId, today, dbx }: CashScope, synced: Synced) {
  const i = schema.purchaseInvoices;
  return synced("supplier_invoice")
    ? []
    : await dbx
        .select({
          id: i.id,
          number: i.invoiceNumber,
          kind: i.kind,
          supplierId: i.supplierId,
          ttc: i.totalTtc,
          date: i.invoiceDate,
          due: i.dueDate,
          supplier: schema.suppliers.name,
          terms: schema.suppliers.paymentTermsDays,
        })
        .from(i)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, i.supplierId))
        .where(
          and(
            eq(i.organizationId, ctx.organizationId),
            eq(i.establishmentId, establishmentId),
            isNull(i.cancelledAt),
            isNull(i.paidAt),
            gte(i.invoiceDate, addDays(today, -365)),
            sql`not exists (select 1 from ${schema.bankTransactions} bt where bt.purchase_invoice_id = ${i.id})`,
          ),
        )
        .orderBy(asc(i.invoiceDate));
}
export type AltairInvoice = Awaited<ReturnType<typeof altairOpenInvoices>>[number];

/** Factures auxquelles une transaction peut correspondre. */
function invoiceCandidates(suppliers: Rec[], customers: Rec[], altairUnpaid: AltairInvoice[], synced: Synced) {
  const invoiceCands: InvoiceCandidate[] = [
    ...suppliers
      .filter((r) => r.amount && r.paymentStatus !== "unknown")
      .map((r) => ({
        ref: `pl:${r.externalId}`,
        source: "pennylane_supplier" as const,
        label: r.label ?? r.number ?? "Facture fournisseur",
        number: r.number,
        amount: r.amount!,
        date: r.date,
        dueDate: r.dueDate,
        thirdParty: r.thirdParty,
      })),
    ...customers
      .filter((r) => r.amount && r.paymentStatus !== "unknown")
      .map((r) => ({
        ref: `pl:${r.externalId}`,
        source: "pennylane_customer" as const,
        label: r.label ?? r.number ?? "Facture client",
        number: r.number,
        amount: r.amount!,
        date: r.date,
        dueDate: r.dueDate,
        thirdParty: r.thirdParty,
      })),
  ];
  if (!synced("supplier_invoice"))
    invoiceCands.push(
      ...altairUnpaid.map((a) => ({
        ref: `al:${a.id}`,
        source: "altair_purchase" as const,
        label: `${a.supplier} · facture ${a.number}`,
        number: a.number,
        amount: a.ttc,
        date: a.date,
        dueDate: a.due,
        thirdParty: a.supplier,
      })),
    );
  return invoiceCands;
}

export function classifiedTransactions(
  today: string,
  { banks, plTx, suppliers, customers }: { banks: Rec[]; plTx: Rec[]; suppliers: Rec[]; customers: Rec[] },
  altairUnpaid: AltairInvoice[],
  sales: SalesDay[],
  rules: Awaited<ReturnType<typeof listRules>>,
  synced: Synced,
) {
  const accName = new Map(banks.map((b) => [b.externalId, b.label]));
  const invoices = indexInvoices(invoiceCandidates(suppliers, customers, altairUnpaid, synced));
  const used = new Set<string>();
  const displayFrom = addDays(today, -90);
  // Rapprochées sur tout l'historique lu : un loyer trimestriel payé sur facture il y a plus de 90 jours passait pour une
  // habitude à prévoir, en plus de sa prochaine facture (C19-251).
  const lines = plTx
    .filter((r) => r.date && r.amount)
    .sort((a, b) => a.date!.localeCompare(b.date!))
    .map((r) => ({
      r,
      ...classifyTransaction({ label: r.label, amount: r.amount!, categories: txCategories(r) }, rules),
      match: null as TxMatch | null,
    }));
  // Du plus certain au moins certain : numéro de facture dans le libellé, puis rapprochement sûr, puis probable. Une opération
  // du même montant, datée d'avant, prenait la facture d'une autre dont le libellé dit pourtant le numéro ou le nom (C19-313).
  const passes: ((m: TxMatch, label: string | null) => boolean)[] = [
    (m, label) => m.kind === "invoice" && quotesInvoice(label, m.invoice),
    (m) => m.confidence === "sure",
    () => true,
  ];
  for (const enough of passes)
    for (const x of lines) {
      if (x.match) continue;
      const found = matchTransaction(
        { amount: x.r.amount!, date: x.r.date!, label: x.r.label, category: x.category },
        invoices,
        sales,
        used,
      );
      if (!found || !enough(found, x.r.label)) continue;
      x.match = found;
      used.add(found.kind === "invoice" ? found.invoice.ref : `sales:${found.method}:${found.date}`);
    }
  const history: CashTx[] = lines
    .map(({ r, category, source, match }) => {
      if (match?.kind === "invoice") {
        category =
          match.invoice.source === "pennylane_customer"
            ? category?.startsWith("ventes")
              ? category
              : "ventes_autres"
            : "fournisseurs";
        source = "invoice";
      }
      if (match?.kind === "sales") source = source ?? "sales";
      return {
        id: r.externalId,
        date: r.date!,
        label: r.label,
        amount: r.amount!,
        category,
        categorySource: source,
        match,
        account: r.bankAccountRef ? (accName.get(r.bankAccountRef) ?? null) : null,
      };
    })
    .reverse();
  const txs = history.filter((t) => t.date >= displayFrom);
  const txStats = {
    total: txs.length,
    classified: txs.filter((t) => t.category).length,
    matched: txs.filter((t) => t.match).length,
  };
  return { txs, history, txStats };
}
