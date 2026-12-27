import type { BudgetBoard } from "@/lib/services/purchasing/purchase-budgets";
import type { PosteBudgetView } from "./budget-bar";

/** Jauges du serveur → données sérialisables pour l'écran (montants en chaînes). */
export function budgetViews(board: BudgetBoard): PosteBudgetView[] {
  return board.postes.map((p) => ({
    costCenter: p.costCenter,
    label: p.label,
    budget: p.gauge.budget?.toFixed() ?? null,
    spent: p.gauge.spent.toFixed(),
    pending: p.gauge.pending.toFixed(),
    pendingCount: p.pendingCount,
    unpricedCount: p.unpricedCount,
  }));
}
