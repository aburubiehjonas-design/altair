/** Trésorerie des relevés : sorties habituelles et achats à venir, ajoutés aux encaissements estimés (fonction pure). */

import { Money } from "@/lib/finance";
import {
  ESSENTIAL_CATEGORIES,
  habitualOutflows,
  plannedOver,
  upcomingPurchases,
  type PastTx,
  type PlannedOutflow,
} from "@/lib/bank/habitual";
import { bankCategoryLabel, type Flow } from "@/lib/bank/rules";
import { type plannedFlows } from "@/lib/bank/planned";
import { addDays } from "@/lib/reservations/rules";
import { type InvoiceFlow } from "@/lib/services/finance/bank-tresorerie-factures";

export function habitualSide(
  past: PastTx[],
  plans: readonly PlannedOutflow[],
  flowsDue: ReturnType<typeof plannedFlows>,
  invoiceFlows: readonly InvoiceFlow[],
  today: string,
  end: string,
) {
  const habitualFlows: Flow[] = [];
  const planned = plannedOver(plans, today, end, flowsDue.unreadFrom);
  const known = habitualOutflows(past, today, end, planned.replaced);
  const habitual = planned.keep(known);
  const far = addDays(today, 230);
  const planNotes = [...planned.notes, ...planned.smaller(habitualOutflows(past, today, far, new Set()), far)];
  const purchases = upcomingPurchases(
    past,
    [
      ...invoiceFlows.filter((f) => !f.overdue),
      ...flowsDue.flows
        .filter((f) => !f.late && f.item.category === "fournisseurs" && Money.of(f.item.amount).isNegative())
        .map((f) => ({ date: f.date, amount: f.item.amount })),
    ].map((f) => ({ date: f.date, amount: Money.of(f.amount).negate().toFixed() })),
    today,
    end,
  );
  for (const f of [...habitual, ...(purchases?.flows ?? [])])
    habitualFlows.push({ date: f.date, amount: f.amount, label: f.label, kind: "prevu" });
  const seen = new Set<string>([
    ...planned.categories,
    ...known.map((f) => f.category),
    ...habitualOutflows(past, today, addDays(today, 100), planned.replaced).map((f) => f.category),
  ]);
  const missingOutflows = ESSENTIAL_CATEGORIES.filter((c) => !seen.has(c)).map((c) => bankCategoryLabel(c));
  return { habitualFlows, missingOutflows, planNotes };
}
