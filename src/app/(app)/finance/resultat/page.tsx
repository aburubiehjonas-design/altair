import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getOperatingResult, getSalesMetrics } from "@/lib/services/reporting";
import { doubleCountFlags, listExpenses } from "@/lib/services/expenses";
import { COGS_METHOD_LABEL, EXPENSE_CATEGORIES, Money, formatEUR } from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { FigureCard, StatusBadge, formatFigure } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { resultDoubleCountAction } from "./actions";

export const metadata: Metadata = { title: "Résultat opérationnel estimé" };

export default async function ResultPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canSales = hasPermission(s.ctx.role, "sales.view");
  const canExpenses = hasPermission(s.ctx.role, "expenses.view");
  const canDecide = hasPermission(s.ctx.role, "expenses.create");
  const canStock = hasPermission(s.ctx.role, "stock.view");
  const [r, sales, flags, expenses] = await Promise.all([
    getOperatingResult(s.ctx, scope.establishmentIds, scope.period),
    canSales ? getSalesMetrics(s.ctx, scope.establishmentIds, scope.period) : null,
    canExpenses ? doubleCountFlags(s.ctx, scope.establishmentIds, scope.period) : null,
    canExpenses ? listExpenses(s.ctx, scope.establishmentIds, scope.period) : [],
  ]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const expenseLabel = new Map(expenses.map((e) => [e.id, e.label]));
  const flagged = flags ? [...flags.values()] : [];
  const rows = EXPENSE_CATEGORIES.map((c) => ({ ...c, line: r.chargesByCategory.find((x) => x.category === c.code) }));
  const cogsRows = rows.filter((c) => c.group === "cost_of_goods");
  const otherRows = rows.filter((c) => c.group !== "cost_of_goods");
  const revenue = r.revenueHt.value ? Money.of(r.revenueHt.value) : null;
  const pctOf = (amount: Money | null) => (amount && revenue && !revenue.isZero() ? amount.div(revenue.amount).mul(100).round().toFixed().replace(".", ",") + " %" : "—");
  const methodTone = r.cogsMethod.method === "purchases" || r.cogsMethod.detail.some((d) => d.warnings.length || d.fallbackCategories.length) ? "warning" : "info";

  const catRow = (c: (typeof rows)[number]) => {
    const amount = c.line ? Money.of(c.line.amountHt) : null;
    return (
      <tr key={c.code}>
        <td className="pl-6">{c.label}{c.line && <span className="ml-1 text-xs text-muted">({c.line.entries})</span>}</td>
        <td className="num text-right">{amount ? (amount.isNegative() ? `+${formatEUR(amount.negate())}` : `−${formatEUR(amount)}`) : "Donnée manquante"}</td>
        <td className="num text-right text-muted">{pctOf(amount)}</td>
        <td>{c.line ? <StatusBadge status="estimated" /> : <StatusBadge status="missing" />}</td>
      </tr>
    );
  };

  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Résultat opérationnel estimé"
        description="Compte de résultat de gestion simplifié : CA HT importé moins coût des marchandises (variation de stock si deux inventaires validés encadrent la période, sinon achats à la date de facture) et charges HT saisies, proratisées au jour. Ce n'est pas le résultat comptable (Pennylane fait foi)."
        actions={<ScopeFilter action="/finance/resultat" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />} />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <FigureCard figure={r.revenueHt} />
        <FigureCard figure={r.chargesHt} />
        <FigureCard figure={r.operatingResult} emphasis />
      </div>
      <div className="mt-4 grid items-start gap-4 sm:grid-cols-3">
        <FigureCard figure={r.costOfGoods} />
        <FigureCard figure={r.grossMargin} />
        <FigureCard figure={r.grossMarginRate} />
      </div>

      <section className="mt-4" aria-label="Méthode du coût des marchandises" data-cogs-method={r.cogsMethod.method}>
        <Alert tone={methodTone} title={r.cogsMethod.detail.length === 1 ? "Méthode du coût des marchandises" : `Méthode du coût des marchandises : ${r.cogsMethod.label}`}>
          <ul className="list-disc space-y-1 pl-4">
            {r.cogsMethod.detail.map((d) => (
              <li key={d.establishmentId}>
                {scope.establishmentIds.length > 1 && <strong>{estName.get(d.establishmentId)} : </strong>}
                {d.reason}
                {d.inventories.length > 1 && (canStock
                  ? <> · <Link className="text-accent hover:underline" href={`/stocks/inventaires?debut=${d.inventories[0]!.id}&fin=${d.inventories[d.inventories.length - 1]!.id}`}>Voir le calcul dans Stocks</Link></>
                  : null)}
                {d.fallbackCategories.map((f) => <span key={f.category} className="block text-xs">{f.reason}.</span>)}
                {d.warnings.map((w) => <span key={w} className="block text-xs text-warning">{w}</span>)}
              </li>
            ))}
          </ul>
        </Alert>
      </section>

      {r.missingCategories.length > 0 && (
        <div className="mt-4"><Alert tone="warning" title="Résultat incomplet">Aucune charge saisie pour : {r.missingCategories.map((c) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label).join(", ")}. Le résultat affiché est donc surestimé.</Alert></div>
      )}
      <Card className="mt-6">
        <CardTitle hint="Montants HT proratisés à la période sélectionnée.">Détail par catégorie</CardTitle>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead><tr><th>Poste</th><th className="text-right">Montant HT</th><th className="text-right">% du CA HT</th><th>Statut</th></tr></thead>
            <tbody>
              <tr className="font-semibold"><td>Chiffre d&apos;affaires HT</td><td className="num text-right">{r.revenueHt.value ? formatEUR(Money.of(r.revenueHt.value)) : "Donnée manquante"}</td><td className="num text-right">{r.revenueHt.value ? "100,00 %" : "—"}</td><td><StatusBadge status={r.revenueHt.status} /></td></tr>
              <tr><td className="text-xs text-muted" colSpan={4}>Coût des marchandises — {COGS_METHOD_LABEL[r.cogsMethod.method]}</td></tr>
              {cogsRows.map(catRow)}
              <tr className="font-semibold" data-row="gross-margin"><td>Marge brute estimée</td><td className="num text-right">{r.grossMargin.value ? formatEUR(Money.of(r.grossMargin.value)) : "Donnée manquante"}</td><td className="num text-right">{r.grossMarginRate.value ? r.grossMarginRate.value.replace(".", ",") + " %" : "—"}</td><td><StatusBadge status={r.grossMargin.status} /></td></tr>
              {otherRows.map(catRow)}
              <tr className="font-semibold"><td>Résultat opérationnel estimé</td><td className="num text-right">{r.operatingResult.value ? formatEUR(Money.of(r.operatingResult.value)) : "Donnée manquante"}</td><td className="num text-right">{r.operatingMargin.value ? r.operatingMargin.value.replace(".", ",") + " %" : "—"}</td><td><StatusBadge status={r.operatingResult.status} /></td></tr>
            </tbody>
          </table>
        </div>
      </Card>

      {flagged.length > 0 && (
        <Card className="mt-6" data-section="double-count">
          <CardTitle hint="Charges « achats alimentaires » ou « boissons » recoupant des factures d'achat de la même catégorie. Rien n'est supprimé : une charge suspecte est exclue du résultat estimé tant que vous ne l'avez pas gardée ; les charges gardées restent listées avec le badge « Conservée ».">Charges suspectes de double comptage</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Charge</th><th className="text-right">HT sur la période</th><th>Factures concernées</th><th>Recoupement</th><th>Traitement</th>{canDecide && <th><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>
                {flagged.map((f) => (
                  <tr key={f.expenseId} data-flag={f.excluded ? "excluded" : "kept"}>
                    <td><p className="font-medium">{expenseLabel.get(f.expenseId) ?? "Charge"}</p><p className="text-xs text-muted">{EXPENSE_CATEGORIES.find((c) => c.code === f.category)?.label}{scope.establishmentIds.length > 1 ? ` · ${estName.get(f.establishmentId)}` : ""}</p></td>
                    <td className="num text-right">{formatEUR(Money.of(f.amountHt))}</td>
                    <td className="text-xs">{f.invoiceIds.map((id, i) => <span key={id}>{i > 0 && ", "}<Link className="text-accent hover:underline" href={`/achats/factures/${id}`}>facture {i + 1}</Link></span>)}</td>
                    <td><Badge tone={f.confidence === "certain" ? "danger" : "warning"}>{f.confidence === "certain" ? "Certain" : "Probable"}</Badge></td>
                    <td className="text-xs">{f.excluded ? <Badge tone="warning">Exclue du résultat</Badge> : <Badge tone="info">Conservée</Badge>}<p className="mt-1 text-muted">{f.reason}</p></td>
                    {canDecide && (
                      <td className="whitespace-nowrap">
                        <form action={resultDoubleCountAction} className="flex gap-1">
                          <input type="hidden" name="id" value={f.expenseId} />
                          {f.excluded && <button name="decision" value="keep" className={buttonClass("secondary", "sm")}>Garder</button>}
                          {(!f.excluded || f.decision !== "exclude") && <button name="decision" value="exclude" className={buttonClass("ghost", "sm")}>{f.excluded ? "Confirmer l'exclusion" : "Exclure"}</button>}
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="mt-6 grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <FigureCard figure={r.foodCostRatio} /><FigureCard figure={r.beverageCostRatio} /><FigureCard figure={r.laborCostRatio} /><FigureCard figure={r.primeCostRatio} />
      </div>

      {sales && (
        <section className="mt-8 space-y-4" aria-label="Ventes">
          <h2 className="text-lg font-semibold">Ventes</h2>
          <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FigureCard figure={sales.tickets} />
            <FigureCard figure={sales.averageTicketTtc} />
            <FigureCard figure={sales.averageTicketHt} />
            <FigureCard figure={sales.vatCollected} />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardTitle hint="Recalculée ligne à ligne depuis les ventes importées : contrôle de gestion, pas la déclaration de TVA.">TVA collectée par taux</CardTitle>
              {sales.vatByRate.length === 0 ? <p className="text-sm text-muted">Donnée manquante : aucune vente importée sur la période.</p> : (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead><tr><th>Taux</th><th className="text-right">HT</th><th className="text-right">TVA</th><th className="text-right">TTC</th></tr></thead>
                    <tbody>{sales.vatByRate.map((v) => <tr key={v.rate}><td>{v.label}</td><td className="num text-right">{formatFigure(v.ht)}</td><td className="num text-right">{formatFigure(v.vat)}</td><td className="num text-right">{formatFigure(v.ttc)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card>
              <CardTitle hint={sales.paymentCoverage.value ? `${sales.paymentCoverage.value.replace(".", ",")} % des lignes portent un mode de paiement.` : undefined}>Répartition par mode de paiement</CardTitle>
              {sales.paymentSplit.length === 0 ? <p className="text-sm text-muted">Donnée manquante : {sales.paymentCoverage.warnings[0] ?? "aucun mode de paiement dans les ventes importées."}</p> : (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead><tr><th>Mode</th><th className="text-right">Encaissé TTC</th><th className="text-right">Part</th></tr></thead>
                    <tbody>{sales.paymentSplit.map((p) => <tr key={p.method}><td>{p.method}</td><td className="num text-right">{formatFigure(p.ttc)}</td><td className="num text-right">{p.sharePct.value === null ? "Donnée manquante" : formatFigure(p.sharePct)}</td></tr>)}</tbody>
                  </table>
                  <p className="mt-2 text-[11px] text-muted">Un ticket payé avec plusieurs moyens de paiement n&apos;est pas représentable dans le format actuel (un mode par ligne).</p>
                </div>
              )}
            </Card>
          </div>
          <Card>
            <CardTitle hint="Ces champs ne figurent pas dans le format de ventes actuel : rien n'est calculé ni inventé.">Non disponible avec le format de ventes actuel</CardTitle>
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {sales.unavailable.map((u) => (
                <li key={u.key} className="rounded-lg border border-dashed border-border p-3 text-sm" data-unavailable={u.key}>
                  <p className="font-medium">{u.label}</p>
                  <p className="mt-1"><StatusBadge status="missing" /></p>
                  <p className="mt-1 text-[11px] text-muted">{u.reason}</p>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </>
  );
}
