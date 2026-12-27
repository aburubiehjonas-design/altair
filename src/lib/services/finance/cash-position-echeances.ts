/** Trésorerie : échéancier des factures à payer et à encaisser, avoirs déduits, et flux prévus. */

import { pluriel } from "@/lib/format/pluriel";
import { Money, formatEUR } from "@/lib/finance";
import { type PastTx } from "@/lib/bank/habitual";
import { plannedFlows } from "@/lib/bank/planned";
import {
  applySupplierCredits,
  creditNotes,
  creditSuffix,
  type OpenBill,
  type OpenCredit,
} from "@/lib/bank/supplier-credits";
import { addDays } from "@/lib/reservations/rules";
import { listPlanItems } from "@/lib/services/finance/bank-tresorerie";
import { findDuplicates } from "@/lib/pennylane/duplicates";
import { type Rec, isDue, left, type CashScope, type DueItem } from "@/lib/services/finance/cash-position-commun";
import { type AltairInvoice } from "@/lib/services/finance/cash-position-mouvements";

export async function dueItems(
  { ctx, establishmentId, today, end, dbx }: CashScope,
  suppliers: Rec[],
  customers: Rec[],
  altairOpen: AltairInvoice[],
  altairUnpaid: AltairInvoice[],
  /** Opérations de la banque dont vient le solde de départ. */
  read: readonly PastTx[],
) {
  const due: DueItem[] = [];
  const dueOf = (r: Rec) => r.dueDate ?? (r.date ? addDays(r.date, 30) : today);
  // C19-017 : un avoir diminue les factures à payer du même fournisseur, il n'est jamais une entrée d'argent.
  const isCredit = (r: Rec) => Money.of(left(r)).isNegative();
  // Reçue deux fois : « À payer » la propose déjà « Ne pas payer », la prévision ne la compte pas non plus (C19-116), sauf
  // si la direction a décidé de la payer.
  const duplicates = findDuplicates(
    suppliers
      .filter((r) => r.paymentStatus !== "unknown" && r.amount && !Money.of(r.amount).isNegative())
      .map((r) => ({
        id: r.externalId,
        establishmentId,
        number: r.number,
        supplier: r.thirdParty ?? r.label,
        date: r.date,
        paid: r.paymentStatus === "paid",
      })),
  );
  const duplicated = (r: Rec) => duplicates.has(r.externalId) && r.payDecision !== "pay";
  const openSuppliers = suppliers.filter((r) => isDue(r) && !duplicated(r));
  const skipped = suppliers.filter((r) => isDue(r) && duplicated(r));
  const duplicateNotes = skipped.length
    ? [
        `${pluriel(skipped.length, "facture reçue deux fois", "factures reçues deux fois")} (${formatEUR(
          Money.sum(skipped.map((r) => Money.of(left(r)))),
        )}) : non ${skipped.length > 1 ? "comptées" : "comptée"}, à vérifier dans À payer.`,
      ]
    : [];
  const bills: OpenBill[] = [
    ...openSuppliers
      .filter((r) => !isCredit(r))
      .map((r) => ({ id: `pl:${r.externalId}`, supplier: r.thirdParty, due: dueOf(r), amount: Money.of(left(r)) })),
    ...altairUnpaid.map((a) => ({
      id: `al:${a.id}`,
      supplier: a.supplierId,
      due: a.due ?? addDays(a.date, a.terms ?? 30),
      amount: Money.of(a.ttc),
    })),
  ];
  const openCredits: OpenCredit[] = [
    ...openSuppliers.filter(isCredit).map((r) => ({
      supplier: r.thirdParty,
      number: r.number,
      date: r.date ?? today,
      amount: Money.of(left(r)).negate(),
    })),
    ...altairOpen
      .filter((a) => a.kind === "credit_note")
      .map((a) => ({ supplier: a.supplierId, number: a.number, date: a.date, amount: Money.of(a.ttc) })),
  ];
  const credited = applySupplierCredits(bills, openCredits);
  const supplierCreditNotes = creditNotes(credited);
  for (const r of openSuppliers) {
    const d = dueOf(r);
    const rest = credited.rest.get(`pl:${r.externalId}`);
    if (d <= end && rest && !rest.isZero())
      due.push({
        date: d,
        amount: rest.negate().toFixed(),
        label: `${r.thirdParty ?? r.label ?? "Fournisseur"}${r.number ? ` · ${r.number}` : ""}${creditSuffix(credited.usedOn.get(`pl:${r.externalId}`))}`,
        kind: "fournisseur",
        overdue: d < today,
        source: "Pennylane",
        estimated: !r.dueDate,
        ref: r.externalId,
      });
  }
  for (const r of customers.filter(isDue)) {
    const d = dueOf(r);
    if (d <= end)
      due.push({
        date: d,
        amount: Money.of(left(r)).toFixed(),
        label: `${r.thirdParty ?? r.label ?? "Client"}${r.number ? ` · ${r.number}` : ""}`,
        kind: "client",
        // Un avoir client est une somme à rendre, pas une facture à relancer.
        overdue: d < today && !Money.of(left(r)).isNegative(),
        source: "Pennylane",
        estimated: !r.dueDate,
        ref: r.externalId,
      });
  }
  for (const a of altairUnpaid) {
    const d = a.due ?? addDays(a.date, a.terms ?? 30);
    const rest = credited.rest.get(`al:${a.id}`)!;
    if (d <= end && !rest.isZero())
      due.push({
        date: d,
        amount: rest.negate().toFixed(),
        label: `${a.supplier} · ${a.number}${creditSuffix(credited.usedOn.get(`al:${a.id}`))}`,
        kind: "fournisseur",
        overdue: d < today,
        source: "Achats ALTAIR (secours)",
        estimated: !a.due,
        ref: a.id,
      });
  }
  const planItems = await listPlanItems(ctx, establishmentId, dbx);
  // C12-182, C12-183 : un flux déjà passé en banque est dans le solde ; une sortie pas encore lue reste à compter.
  const flowsDue = plannedFlows(planItems, read, today, end);
  for (const f of flowsDue.flows)
    due.push({
      date: f.date,
      amount: Money.of(f.item.amount).toFixed(),
      label: f.late ? `${f.item.label} (pas encore lu en banque)` : f.item.label,
      kind: "prevu",
      overdue: false,
      source: "Flux prévus",
      estimated: true,
      ref: f.item.id,
    });
  return { flowsDue, due, duplicated, duplicateNotes, supplierCreditNotes, planItems };
}
