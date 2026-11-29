import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPayrollParameters } from "@/lib/services/payroll-cost";
import { getOperatingResult } from "@/lib/services/reporting";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { FigureCard } from "@/components/finance/figure";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { deletePayrollParametersAction, savePayrollParametersAction } from "./actions";

export const metadata: Metadata = { title: "Masse salariale estimée" };

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const pct = (v: string | null) => (v === null ? "Donnée manquante" : `${v.replace(/\.?0+$/, "").replace(".", ",")} %`);

export default async function PayrollSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? null;
  const canEdit = hasPermission(s.ctx.role, "budget.manage");
  const today = todayParis();
  const month = { from: `${today.slice(0, 7)}-01`, to: today };
  const [versions, r] = est ? await Promise.all([getPayrollParameters(s.ctx, est.id), getOperatingResult(s.ctx, [est.id], month)]) : [[], null];
  // Une version sans coefficient (seuil seul) reprend le coefficient de la version précédente (`chargeRateAt`).
  const current = versions.find((v) => v.effectiveFrom <= today && v.employerChargePct !== null) ?? null;

  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Masse salariale estimée"
        description="Heures validées, sinon pointées, sinon planning publié × taux horaire brut du contrat × (1 + coefficient de charges patronales). Estimation de gestion : elle ne remplace ni les bulletins de paie (cabinet de paie ou expert-comptable) ni la comptabilité Pennylane."
        actions={
          <form method="get" action="/finance/masse-salariale" className="flex items-end gap-2" aria-label="Choisir l'établissement">
            <div><label htmlFor="ms-e" className="mb-1 block text-[11px] text-muted">Établissement</label>
              <Select id="ms-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-[13px]">
                {scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </Select></div>
            <button type="submit" className="h-9 rounded-lg border border-border px-3 text-sm hover:border-accent">Afficher</button>
          </form>
        } />
      {!est ? <Alert tone="info" title="Aucun établissement accessible." /> : (
        <>
          {r && (
            <section aria-label="Mois en cours" className="grid items-start gap-4 sm:grid-cols-3">
              <FigureCard figure={r.payrollGross} />
              <FigureCard figure={r.payrollLoaded} />
              <FigureCard figure={r.laborCostRatio} />
            </section>
          )}
          <p className="mt-2 text-xs text-muted">Mois en cours, du {frDate(month.from)} au {frDate(month.to)}. Détail, méthode et recoupements avec les charges saisies : <Link className="text-accent hover:underline" href={`/finance/resultat?e=${est.id}&from=${month.from}&to=${month.to}`}>Finance › Résultat</Link>.</p>

          <div className="mt-4">
            {current?.employerChargePct
              ? <Alert tone="info" title={`Coefficient de charges patronales en vigueur : ${pct(current.employerChargePct)} (à valider par l'expert-comptable)`}>{current.sourceNote ?? "Origine du taux non précisée."}</Alert>
              : <Alert tone="warning" title="Coefficient de charges patronales : Donnée manquante — à renseigner">Sans coefficient, la masse salariale chargée n&apos;est pas calculée et rien n&apos;est injecté dans le résultat estimé. ALTAIR ne propose aucun taux par défaut.</Alert>}
          </div>

          <Card className="mt-6" data-section="payroll-versions">
            <CardTitle hint="Une version s'applique à partir de sa date d'effet jusqu'à la suivante : les mois passés (N-1, N-2) gardent le taux de leur époque.">Paramètres — {est.name}</CardTitle>
            {versions.length === 0 ? <p className="text-sm text-muted">Aucune version enregistrée.</p> : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>À partir du</th><th className="text-right">Charges patronales</th><th className="text-right">Seuil d&apos;alerte</th><th>Origine du taux</th><th>Saisi par</th>{canEdit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
                  <tbody>
                    {versions.map((v) => (
                      <tr key={v.id} data-version={v.effectiveFrom}>
                        <td>{frDate(v.effectiveFrom)}</td>
                        <td className="num text-right">{v.employerChargePct !== null ? pct(v.employerChargePct) : <span className="text-muted">Version précédente</span>}</td>
                        <td className="num text-right">{v.laborAlertPct ? pct(v.laborAlertPct) : <span className="text-muted">Version précédente, sinon objectif du budget</span>}</td>
                        <td className="text-xs">{v.sourceNote ?? "—"}</td>
                        <td className="text-xs text-muted">{v.author}</td>
                        {canEdit && (
                          <td>
                            <ActionForm action={deletePayrollParametersAction} hidden={{ id: v.id }} submit="Supprimer" confirm="Supprimer cette version ? Les calculs des périodes concernées changeront." className="flex items-center gap-2 space-y-0" buttonClass="h-8 rounded-md border border-border px-2 text-xs hover:border-danger">
                              <Input name="reason" required minLength={3} placeholder="Motif" aria-label="Motif de suppression" className="h-8 w-32 text-xs" />
                            </ActionForm>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {canEdit ? (
            <Card className="mt-6" data-section="payroll-form">
              <CardTitle hint="Taux fourni par votre expert-comptable ou votre cabinet de paie. ALTAIR ne propose aucun taux par défaut. La même date d'effet remplace la version existante.">Nouvelle version</CardTitle>
              <ActionForm action={savePayrollParametersAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div><Label htmlFor="ms-from" required>À partir du</Label><Input id="ms-from" name="effectiveFrom" type="date" required defaultValue={month.from} /></div>
                  <div><Label htmlFor="ms-coef">Charges patronales (% du brut)</Label><Input id="ms-coef" name="employerChargePct" inputMode="decimal" placeholder="vide : version précédente" /></div>
                  <div><Label htmlFor="ms-seuil">Seuil d&apos;alerte (% du CA HT)</Label><Input id="ms-seuil" name="laborAlertPct" inputMode="decimal" placeholder="vide : version précédente, sinon budget" /></div>
                </div>
                <div><Label htmlFor="ms-note">Origine du taux</Label><Input id="ms-note" name="sourceNote" maxLength={300} placeholder="ex. taux transmis par le cabinet le 12/11/2026" /></div>
                <p className="text-[11px] text-muted">Le coefficient est affiché partout avec la mention « à valider par l&apos;expert-comptable ». Un champ laissé vide reprend la valeur de la version précédente (même date d&apos;effet : la valeur déjà saisie est gardée ; pour l&apos;effacer, supprimez la version). Sans seuil ni objectif labor cost au budget du mois, aucune alerte n&apos;est émise.</p>
              </ActionForm>
            </Card>
          ) : <p className="mt-4 text-xs text-muted">Lecture seule : la direction ou le comptable renseignent ces paramètres.</p>}
        </>
      )}
    </>
  );
}
