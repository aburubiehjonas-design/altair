/** Trésorerie des relevés : factures fournisseurs à payer, avoirs déduits. */

import { and, asc, eq, gte, isNull, sql } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { applySupplierCredits, creditSuffix } from "@/lib/bank/supplier-credits";
import { type Flow } from "@/lib/bank/rules";
import { addDays } from "@/lib/reservations/rules";

export type InvoiceFlow = Flow & { overdue: boolean; supplier: string; id: string };

/** Factures à payer jusqu'à `end` pour les comptes ouverts depuis `since`. L'appelant a vérifié le droit et l'établissement. */
export async function unpaidSupplierInvoices(
  ctx: AccessContext,
  establishmentId: string,
  { today, end, since }: { today: string; end: string; since: string },
  dbx: DB,
) {
  // Factures fournisseurs à payer (depuis l'ouverture du premier compte) : échéance, sinon date + délai du fournisseur, sinon + 30 jours.
  const i = schema.purchaseInvoices;
  const unpaid = await dbx
    .select({
      id: i.id,
      number: i.invoiceNumber,
      kind: i.kind,
      totalTtc: i.totalTtc,
      invoiceDate: i.invoiceDate,
      dueDate: i.dueDate,
      supplierId: i.supplierId,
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
        gte(i.invoiceDate, addDays(since, -120)),
        sql`not exists (select 1 from ${schema.bankTransactions} bt where bt.purchase_invoice_id = ${i.id})`,
      ),
    )
    .orderBy(asc(i.invoiceDate));
  // C19-017 : un avoir diminue les factures à payer du même fournisseur, il n'est jamais une entrée d'argent.
  const dueOf = (u: (typeof unpaid)[number]) => u.dueDate ?? addDays(u.invoiceDate, u.terms ?? 30);
  const openBills = unpaid.filter((u) => u.kind !== "credit_note" && dueOf(u) >= since);
  const credits = unpaid.filter((u) => u.kind === "credit_note");
  const credited = applySupplierCredits(
    openBills.map((u) => ({ id: u.id, supplier: u.supplierId, due: dueOf(u), amount: Money.of(u.totalTtc) })),
    credits.map((u) => ({
      supplier: u.supplierId,
      number: u.number,
      date: u.invoiceDate,
      amount: Money.of(u.totalTtc),
    })),
  );
  const invoiceFlows: InvoiceFlow[] = openBills
    .map((u) => ({
      id: u.id,
      date: dueOf(u),
      amount: credited.rest.get(u.id)!.negate().toFixed(),
      label: `${u.supplier} · facture ${u.number}${creditSuffix(credited.usedOn.get(u.id))}`,
      kind: "facture" as const,
      ref: u.id,
      overdue: dueOf(u) < today,
      supplier: u.supplier,
    }))
    .filter((f) => f.date <= end && !Money.of(f.amount).isZero());
  return { invoiceFlows, credits, credited };
}
