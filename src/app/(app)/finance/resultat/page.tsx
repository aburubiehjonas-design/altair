import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { getOperatingResult } from "@/lib/services/reporting";
import { EXPENSE_CATEGORIES, Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { FigureCard, StatusBadge } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Résultat opérationnel estimé" };

export default async function ResultPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const r = await getOperatingResult(s.ctx, scope.establishmentIds, scope.period);
  const rows = EXPENSE_CATEGORIES.map((c) => ({ ...c, line: r.chargesByCategory.find((x) => x.category === c.code) }));
  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Résultat opérationnel estimé"
        description="Compte de résultat de gestion simplifié : CA HT importé moins charges HT saisies, proratisées au jour. Ce n'est pas le résultat comptable (Pennylane fait foi)."
        actions={<ScopeFilter action="/finance/resultat" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />} />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <FigureCard figure={r.revenueHt} />
        <FigureCard figure={r.chargesHt} />
        <FigureCard figure={r.operatingResult} emphasis />
      </div>
      {r.missingCategories.length > 0 && (
        <div className="mt-4"><Alert tone="warning" title="Résultat incomplet">Aucune charge saisie pour : {r.missingCategories.map((c) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label).join(", ")}. Le résultat affiché est donc surestimé.</Alert></div>
      )}
      <Card className="mt-6">
        <CardTitle hint="Montants HT proratisés à la période sélectionnée.">Détail par catégorie</CardTitle>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead><tr><th>Poste</th><th className="text-right">Montant HT</th><th className="text-right">% du CA HT</th><th>Statut</th></tr></thead>
            <tbody>
              <tr className="font-semibold"><td>Chiffre d&apos;affaires HT</td><td className="num text-right">{r.revenueHt.value ? formatEUR(Money.of(r.revenueHt.value)) : "—"}</td><td className="num text-right">100,00 %</td><td><StatusBadge status={r.revenueHt.status} /></td></tr>
              {rows.map((c) => {
                const amount = c.line ? Money.of(c.line.amountHt) : null;
                const pct = amount && r.revenueHt.value && !Money.of(r.revenueHt.value).isZero() ? amount.div(r.revenueHt.value).mul(100).round().toFixed().replace(".", ",") + " %" : "—";
                return (
                  <tr key={c.code}>
                    <td className="pl-6">{c.label}{c.line && <span className="ml-1 text-xs text-muted">({c.line.entries})</span>}</td>
                    <td className="num text-right">{amount ? `−${formatEUR(amount)}` : "—"}</td>
                    <td className="num text-right text-muted">{pct}</td>
                    <td>{c.line ? <StatusBadge status="estimated" /> : <StatusBadge status="missing" />}</td>
                  </tr>
                );
              })}
              <tr className="font-semibold"><td>Résultat opérationnel estimé</td><td className="num text-right">{r.operatingResult.value ? formatEUR(Money.of(r.operatingResult.value)) : "—"}</td><td className="num text-right">{r.operatingMargin.value ? r.operatingMargin.value.replace(".", ",") + " %" : "—"}</td><td><StatusBadge status={r.operatingResult.status} /></td></tr>
            </tbody>
          </table>
        </div>
      </Card>
      <div className="mt-6 grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <FigureCard figure={r.foodCostRatio} /><FigureCard figure={r.beverageCostRatio} /><FigureCard figure={r.laborCostRatio} /><FigureCard figure={r.primeCostRatio} />
      </div>
    </>
  );
}
