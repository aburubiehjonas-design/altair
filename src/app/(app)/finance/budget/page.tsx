import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { budgetVsActual, budgetYear, type BudgetLine } from "@/lib/services/budget";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { StatusBadge, formatFigure } from "@/components/finance/figure";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { saveBudgetAction } from "./actions";

export const metadata: Metadata = { title: "Budget mensuel" };
const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shift = (m: string, n: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const pctFr = (v: string) => `${v.replace(".", ",")} %`;
const eur = (v: string) => formatEUR(Money.of(v));
const fmtTarget = (l: BudgetLine, v: string | null) => (v === null ? "—" : l.unit === "EUR" ? eur(v) : l.unit === "percent" ? pctFr(v) : Number(v).toLocaleString("fr-FR"));
const input = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1").replace(".", ","));

export default async function BudgetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const rawM = typeof sp.m === "string" ? sp.m : "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawM) ? rawM : today.slice(0, 7);
  const canEdit = hasPermission(s.ctx.role, "budget.manage");
  const b = await budgetVsActual(s.ctx, scope.establishmentIds, month, today);
  const single = scope.selection !== "all" ? scope.establishments.find((e) => e.id === scope.selection) : scope.establishments.length === 1 ? scope.establishments[0] : undefined;
  const year = single ? await budgetYear(s.ctx, single.id, Number(month.slice(0, 4))) : null;
  const q = (m: string) => `/finance/budget?m=${m}${scope.selection !== "all" ? `&e=${scope.selection}` : ""}`;

  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Budget mensuel"
        description="Vos objectifs du mois face au réalisé estimé d'ALTAIR (ventes importées, achats et charges saisis). Un objectif n'est pas un résultat ; la comptabilité officielle reste Pennylane."
        actions={
          <form method="get" action="/finance/budget" className="flex flex-wrap items-end gap-2" aria-label="Choisir le mois et l'établissement">
            <div><label htmlFor="b-e" className="mb-1 block text-[11px] text-muted">Établissement</label>
              <Select id="b-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-[13px]">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </Select></div>
            <div><label htmlFor="b-m" className="mb-1 block text-[11px] text-muted">Mois</label><Input id="b-m" name="m" type="month" defaultValue={month} className="h-9 text-[13px]" /></div>
            <button type="submit" className="h-9 rounded-lg border border-border px-3 text-sm hover:border-accent">Afficher</button>
          </form>
        } />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}

      <Card data-budget-vs-actual>
        <CardTitle hint={b.current ? `Mois en cours : ${b.elapsed} jour(s) sur ${b.daysInMonth}. Les objectifs en montant et en couverts sont ramenés à la date du jour.` : "Mois complet."}
          action={<span className="flex gap-2 text-sm"><Link href={q(shift(month, -1))} className="text-accent hover:underline">← Mois précédent</Link><Link href={q(shift(month, 1))} className="text-accent hover:underline">Mois suivant →</Link></span>}>
          Budget et réalisé — {monthLabel(month)}
        </CardTitle>
        {!b.complete && (
          <div className="mb-3"><Alert tone="info" title={b.budgeted === 0 ? "Aucun objectif saisi pour ce mois." : `Objectifs saisis pour ${b.budgeted} établissement(s) sur ${b.establishments} : le cumul n'est pas comparable.`}>
            {canEdit ? "Saisissez les objectifs ci-dessous" : "La direction peut les saisir"}{scope.selection === "all" && scope.establishments.length > 1 ? " (choisissez un établissement)." : "."}
          </Alert></div>
        )}
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead><tr><th>Indicateur</th><th className="text-right">Objectif du mois</th>{b.current && <th className="text-right">Objectif à date</th>}<th className="text-right">Réalisé</th><th className="text-right">Écart</th><th>Statut</th></tr></thead>
            <tbody>
              {b.lines.map((l) => (
                <tr key={l.key} data-budget-line={l.key}>
                  <td>{l.label}</td>
                  <td className="num text-right">{fmtTarget(l, l.target)}</td>
                  {b.current && <td className="num text-right text-muted">{l.unit === "percent" ? "—" : fmtTarget(l, l.targetToDate)}</td>}
                  <td className="num text-right">{l.actual.value === null ? <span className="text-muted">Donnée manquante</span> : formatFigure(l.actual)}</td>
                  <td className={`num text-right font-medium ${l.favourable === true ? "text-success" : l.favourable === false ? "text-danger" : "text-muted"}`} data-gap>
                    {l.unit === "percent" ? (l.gapPts === null ? "—" : `${l.gapPts.startsWith("-") ? "" : "+"}${l.gapPts.replace(".", ",")} pt`) : l.attainment === null ? "—" : `${l.attainment.replace(".", ",")} % de l'objectif`}
                  </td>
                  <td><StatusBadge status={l.actual.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted">Vert : objectif tenu (CA et couverts atteints, charges et ratios de coût sous l&apos;objectif). Ratios en % du CA HT ; écart en points.</p>
      </Card>

      {single && year ? (
        <Card className="mt-6" data-budget-year>
          <CardTitle hint={canEdit ? "Montants HT. Laissez une case vide s'il n'y a pas d'objectif ; videz toutes les cases d'un mois pour le retirer." : "Lecture seule : seule la direction modifie le budget."}>
            Objectifs {month.slice(0, 4)} — {single.name}
          </CardTitle>
          <div className="space-y-2">
            {year.map((y) => (
              <details key={y.month} open={y.month === month} className="rounded-xl border border-border px-3 py-2" data-budget-month={y.month}>
                <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{monthLabel(y.month)}</span>
                  <span className="text-xs text-muted">{y.budget ? [y.budget.revenueHt && `CA ${eur(y.budget.revenueHt)}`, y.budget.covers !== null && `${y.budget.covers} couverts`, y.budget.foodCostPct && `food ${pctFr(input(y.budget.foodCostPct))}`].filter(Boolean).join(" · ") || "Objectif partiel" : "Aucun objectif"}</span>
                </summary>
                {canEdit ? (
                  <ActionForm action={saveBudgetAction} hidden={{ establishmentId: single.id, month: y.month }} submit="Enregistrer" className="mt-3 space-y-3">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div><Label htmlFor={`rv-${y.month}`}>CA HT (€)</Label><Input id={`rv-${y.month}`} name="revenueHt" inputMode="decimal" defaultValue={input(y.budget?.revenueHt)} placeholder="ex. 85 000" /></div>
                      <div><Label htmlFor={`cv-${y.month}`}>Couverts</Label><Input id={`cv-${y.month}`} name="covers" inputMode="numeric" defaultValue={input(y.budget?.covers)} /></div>
                      <div><Label htmlFor={`ch-${y.month}`}>Charges HT (€)</Label><Input id={`ch-${y.month}`} name="chargesHt" inputMode="decimal" defaultValue={input(y.budget?.chargesHt)} /></div>
                      <div><Label htmlFor={`fc-${y.month}`}>Food cost (%)</Label><Input id={`fc-${y.month}`} name="foodCostPct" inputMode="decimal" defaultValue={input(y.budget?.foodCostPct)} placeholder="ex. 28" /></div>
                      <div><Label htmlFor={`bc-${y.month}`}>Beverage cost (%)</Label><Input id={`bc-${y.month}`} name="beverageCostPct" inputMode="decimal" defaultValue={input(y.budget?.beverageCostPct)} /></div>
                      <div><Label htmlFor={`lc-${y.month}`}>Labor cost (%)</Label><Input id={`lc-${y.month}`} name="laborCostPct" inputMode="decimal" defaultValue={input(y.budget?.laborCostPct)} /></div>
                    </div>
                    {y.month.slice(5) !== "12" && <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="untilDecember" value="1" className="h-4 w-4" />Appliquer aussi aux mois suivants jusqu&apos;en décembre</label>}
                  </ActionForm>
                ) : null}
              </details>
            ))}
          </div>
        </Card>
      ) : (
        <Card className="mt-6"><CardTitle>Objectifs par établissement</CardTitle>
          <ul className="flex flex-wrap gap-2 text-sm">{scope.establishments.map((e) => <li key={e.id}><Link href={`/finance/budget?m=${month}&e=${e.id}`} className="inline-flex h-10 items-center rounded-lg border border-border px-3 hover:border-accent">{e.name}</Link></li>)}</ul>
        </Card>
      )}
    </>
  );
}
