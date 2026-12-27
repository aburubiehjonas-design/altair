import type { Metadata } from "next";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { requirePage } from "@/lib/auth/session";
import { STRATEGY_DISCLAIMER } from "@/lib/finance";
import { strategyBase } from "@/lib/services/finance/strategy";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { BaseNotices, ScopeForm, fmtDay } from "./simulations-base";
import { HireQuestion, ProfitGoalQuestion, SecondSiteQuestion } from "./simulations-questions";

export const metadata: Metadata = { title: "Simulations" };

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function SimulationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const base = await strategyBase(s.ctx, scope.establishmentIds, todayParis());
  const v = (k: string) => str(sp[k]);
  const keepAll = Object.fromEntries(Object.entries(sp).filter(([, x]) => typeof x === "string")) as Record<
    string,
    string
  >;
  const hiddenExcept = (prefixes: string[]) =>
    Object.entries(keepAll)
      .filter(([k]) => !prefixes.includes(k))
      .map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Simulations"
        description={`Réponses chiffrées aux grandes questions, calculées sur la moyenne mensuelle ${base.months > 1 ? `de vos ${base.months} derniers mois complets` : "de votre dernier mois complet"} (${fmtDay(base.period.from)} → ${fmtDay(base.period.to)}) : ventes importées, achats, charges et masse salariale estimée. Rien n'est enregistré.`}
        actions={scope.establishments.length > 1 ? <ScopeForm scope={scope} hidden={hiddenExcept(["e"])} /> : undefined}
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <BaseNotices base={base} scope={scope} />

      <HireQuestion base={base} v={v} hiddenExcept={hiddenExcept} />
      <SecondSiteQuestion base={base} v={v} hiddenExcept={hiddenExcept} />
      <ProfitGoalQuestion base={base} v={v} hiddenExcept={hiddenExcept} />
      <p className="mt-4 text-xs text-muted">{STRATEGY_DISCLAIMER}</p>
    </>
  );
}
