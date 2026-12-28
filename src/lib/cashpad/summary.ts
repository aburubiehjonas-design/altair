import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import type { CashpadSyncResult } from "@/lib/services/finance/cashpad";

/** Message de fin d'une lecture Cashpad, en français simple. */
export function cashpadSummary(r: CashpadSyncResult): FormState {
  if (r.error) return { status: "error", message: r.error };
  if (!r.closures && !r.tickets && !r.refused)
    return { status: "success", message: "Cashpad lu : aucune nouvelle clôture depuis la dernière lecture." };
  const parts = [
    ...(r.closures ? [`${pluriel(r.closures, "clôture lue", "clôtures lues")}`] : []),
    `${pluriel(r.tickets, "ticket ajouté", "tickets ajoutés")} aux ventes`,
  ];
  if (r.refused)
    parts.push(`${pluriel(r.refused, "ticket refusé", "tickets refusés")} (détail dans la page « Caisse Cashpad »)`);
  return { status: "success", message: `Cashpad lu : ${parts.join(", ")}.` };
}
