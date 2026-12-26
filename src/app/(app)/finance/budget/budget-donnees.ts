import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  budgetFromHistory,
  budgetVsActual,
  budgetYear,
  budgetYearGoal,
  BudgetError,
  type HistoryPreview,
} from "@/lib/services/finance/budget";
import { isBudgetBasis, type BudgetBasis } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { isMonthKey } from "@/lib/web/params";

/** Page Budget : tout ce qu'elle affiche, lu une seule fois. */
export async function budgetPageData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const rawM = typeof sp.m === "string" ? sp.m : "";
  // Un budget se saisit de 2000 à 2100 : une autre année dans l'adresse ouvre le mois en cours, pas une page d'erreur.
  const month = isMonthKey(rawM) && /^(20|2100)/.test(rawM) ? rawM : today.slice(0, 7);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const single =
    scope.selection !== "all"
      ? scope.establishments.find((e) => e.id === scope.selection)
      : scope.establishments.length === 1
        ? scope.establishments[0]
        : undefined;
  const [b, year, goal] = await Promise.all([
    budgetVsActual(s.ctx, scope.establishmentIds, month, today),
    single ? budgetYear(s.ctx, single.id, Number(month.slice(0, 4))) : null,
    budgetYearGoal(s.ctx, scope.establishmentIds, Number(month.slice(0, 4)), today),
  ]);
  const hb: BudgetBasis = isBudgetBasis(sp.hb) ? sp.hb : "last_year";
  // « Calculer » sans pourcentage : garder les mêmes chiffres, au lieu de ne rien répondre (Aide, tour 56).
  const hg = typeof sp.hg === "string" ? sp.hg.trim() || "0" : "";
  let preview: HistoryPreview | null = null;
  let previewError: string | null = null;
  if (single && hg) {
    try {
      preview = await budgetFromHistory(s.ctx, single.id, month, hb, hg, today);
    } catch (e) {
      if (e instanceof BudgetError) previewError = e.message;
      else throw e;
    }
  }
  const q = (m: string) => `/finance/budget?m=${m}${scope.selection !== "all" ? `&e=${scope.selection}` : ""}`;
  return { b, canEdit, goal, hb, hg, month, preview, previewError, q, scope, single, year } as const;
}
export type BudgetPageData = Awaited<ReturnType<typeof budgetPageData>>;
