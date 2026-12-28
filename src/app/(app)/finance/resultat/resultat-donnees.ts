import { yearPurchasesGap } from "@/lib/services/finance/purchases-short";
import { todayParis } from "@/lib/web/scope";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { revenueSplit } from "@/lib/services/team/my-money";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import { doubleCountFlags, listExpenses } from "@/lib/services/finance/expenses";
import { EXPENSE_CATEGORIES, Money, allMissing } from "@/lib/finance";
import { loadScope } from "../../scope-data";

/** Page Résultat : tout ce qu'elle affiche, lu une seule fois. */
export async function resultData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  const central = isCentralPurchasing(s.user);
  const scope = await loadScope(s.ctx, await searchParams, { closedDays: true });
  const canSales = hasPermission(s.ctx, "sales.view");
  const canExpenses = hasPermission(s.ctx, "expenses.view");
  const canDecide = hasPermission(s.ctx, "expenses.create");
  const canStock = hasPermission(s.ctx, "stock.view");
  const canTeam = hasPermission(s.ctx, "team.view");
  const canPayrollSettings = hasPermission(s.ctx, "budget.manage");
  const [r, salesOrVolume, flags, expenses, split, arrivals] = await Promise.all([
    getOperatingResult(s.ctx, scope.establishmentIds, scope.period),
    // Période trop volumineuse pour le détail ligne à ligne (TEC-001) : message, le résultat reste calculé en base.
    canSales
      ? getSalesMetrics(s.ctx, scope.establishmentIds, scope.period).catch((e: unknown) => {
          if (e instanceof SalesVolumeError) return e.message;
          throw e;
        })
      : null,
    canExpenses ? doubleCountFlags(s.ctx, scope.establishmentIds, scope.period) : null,
    canExpenses ? listExpenses(s.ctx, scope.establishmentIds, scope.period) : [],
    revenueSplit(s.ctx, scope.establishmentIds, scope.period),
    salesArrivals(s.ctx, scope.establishmentIds, scope.period, todayParis()),
  ]);
  const purchasesGap = await yearPurchasesGap(s.ctx, scope.establishmentIds, scope.period, r);
  const sales = typeof salesOrVolume === "string" ? null : salesOrVolume;
  const volumeNotice = typeof salesOrVolume === "string" ? salesOrVolume : null;
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const expenseLabel = new Map(expenses.map((e) => [e.id, e.label]));
  const flagged = flags ? [...flags.values()] : [];
  const rows = EXPENSE_CATEGORIES.map((c) => ({ ...c, line: r.chargesByCategory.find((x) => x.category === c.code) }));
  const cogsRows = rows.filter((c) => c.group === "cost_of_goods");
  const otherRows = rows.filter((c) => c.group !== "cost_of_goods");
  const revenue = r.revenueHt.value ? Money.of(r.revenueHt.value) : null;
  const pctOf = (amount: Money | null) =>
    amount && revenue?.amount.gt(0)
      ? amount.div(revenue.amount).mul(100).round().toFixed().replace(".", ",") + " %"
      : "—";
  const payrollInjected = r.payrollMethod.detail.some((d) => d.injected);
  const empName = new Map((r.payrollDetail ?? []).map((d) => [d.employeeId, d.name ?? "Salarié"]));
  const methodTone =
    r.cogsMethod.method === "purchases" ||
    r.cogsMethod.detail.some((d) => d.warnings.length || d.fallbackCategories.length)
      ? "warning"
      : "info";

  // Rien de connu, ni montant ni heure à valider : un encadré remplace la page (C19-229).
  const empty =
    allMissing([r.revenueHt, r.chargesHt, r.costOfGoods, r.payrollGross, r.payrollLoaded, r.payrollChargesHt]) &&
    !expenses.length &&
    !r.payrollOverlaps.length &&
    !flagged.length &&
    !volumeNotice &&
    r.payrollMethod.detail.every(
      (d) =>
        !d.confidential &&
        !d.missingRate.length &&
        Object.values(d.hours).every((m) => m === 0) &&
        d.draftMinutes === 0 &&
        d.pendingClock === 0,
    );
  return {
    arrivals,
    canDecide,
    canPayrollSettings,
    canStock,
    canTeam,
    central,
    cogsRows,
    empName,
    empty,
    estName,
    expenseLabel,
    flagged,
    methodTone,
    otherRows,
    payrollInjected,
    pctOf,
    purchasesGap,
    r,
    rows,
    sales,
    scope,
    split,
    volumeNotice,
  } as const;
}
export type ResultData = Awaited<ReturnType<typeof resultData>>;
