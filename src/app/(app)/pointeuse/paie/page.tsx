import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { payrollMonth } from "@/lib/services/payroll";
import { contractKindLabel } from "@/lib/team/hr";
import { absenceShort } from "@/lib/team/planning";
import { decimalHours } from "@/lib/team/payroll";
import { bonusTotal } from "@/lib/team/payroll-export";
import { Alert, Card, EmptyState, Input, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Préparation de la paie" };
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const fr = (d: string) => d.split("-").reverse().join("/");
const hh = (min: number) => (min ? decimalHours(min) : "—");

export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("clock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = todayParis();
  const raw = typeof sp.m === "string" ? sp.m : "";
  const defaultMonth = (() => { const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - (Number(today.slice(8, 10)) <= 10 ? 1 : 0)); return d.toISOString().slice(0, 7); })();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : defaultMonth;
  const p = est ? await payrollMonth(s.ctx, est.id, month) : null;
  const label = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  const planned = p?.rows.reduce((t, r) => t + r.days.planned, 0) ?? 0;
  const pending = p?.rows.reduce((t, r) => t + r.pendingClock, 0) ?? 0;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Pointeuse" title="Préparation de la paie"
        description="Le document de fin de mois pour le cabinet : heures contractuelles et travaillées, complémentaires et supplémentaires HCR, absences, congés, retards, pauses, primes et anomalies. Le bulletin reste établi par le cabinet."
        actions={
          <form method="get" action="/pointeuse/paie" className="flex flex-wrap items-end gap-2">
            {scope.establishments.length > 1 && (
              <div><label htmlFor="p-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label>
                <select id="p-e" name="e" defaultValue={est?.id} className="h-10 rounded-[10px] border border-border bg-field px-3 pr-8 text-sm text-fg shadow-xs">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></div>
            )}
            <div><label htmlFor="p-m" className="mb-1.5 block text-[13px] font-medium text-fg/90">Mois</label><Input id="p-m" name="m" type="month" defaultValue={month} className="w-auto" /></div>
            <button type="submit" className="h-10 rounded-[10px] border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Afficher</button>
          </form>
        } />
      {!est || !p ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="space-y-4">
          <p className="text-sm text-muted">{est.name} · paie de {label} : semaines du lundi {fr(p.from)} au dimanche {fr(p.to)} ({p.weeks} semaines dont le lundi tombe dans le mois).</p>
          {(planned > 0 || pending > 0) && (
            <Alert tone="warning" title="À vérifier avant l'envoi">
              {planned > 0 && <>{planned} journée(s) comptée(s) d&apos;après le planning faute de shift validé ou de pointage. </>}
              {pending > 0 && <>{pending} pointage(s) hors ligne à valider dans <Link href="/pointeuse" className="underline">Aujourd&apos;hui</Link> (non comptés).</>}
            </Alert>
          )}
          {!p.rows.length ? <EmptyState title="Aucune heure ce mois-ci">Rien n&apos;est planifié, validé ni pointé sur ces semaines.</EmptyState> : (
            <Card data-payroll>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">Heures en décimal (7,50 = 7 h 30). Source : shift validé, sinon pointage, sinon planning.</p>
                <div className="flex flex-wrap gap-2">
                  <a href={`/pointeuse/paie/export?e=${est.id}&m=${month}&f=pdf`} className={buttonClass("secondary", "sm")} data-payroll-export-pdf>PDF</a>
                  <a href={`/pointeuse/paie/export?e=${est.id}&m=${month}&f=xlsx`} className={buttonClass("secondary", "sm")} data-payroll-export-xlsx>Excel</a>
                  <a href={`/pointeuse/paie/export?e=${est.id}&m=${month}`} className={buttonClass("secondary", "sm")} data-payroll-export>CSV</a>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>Salarié</th><th>Contrat</th><th className="!text-right">Contrat (h)</th><th className="!text-right">Travaillées</th><th className="!text-right">Complém. +10 %</th><th className="!text-right">Complém. +25 %</th><th className="!text-right">+10 %</th><th className="!text-right">+20 %</th><th className="!text-right">+50 %</th><th className="!text-right">Repas</th><th>Absences et congés</th><th className="!text-right">Retards</th><th className="!text-right">Pauses</th><th className="!text-right">Primes</th><th>Sources</th></tr></thead>
                  <tbody>{p.rows.map((r) => (
                    <tr key={r.employee.id} data-payroll-row={r.employee.name}>
                      <td className="whitespace-nowrap"><span className="font-medium">{r.employee.name}</span><span className="block text-xs text-muted">{r.employee.team}</span></td>
                      <td className="whitespace-nowrap text-xs">{r.contract ? `${contractKindLabel(r.contract.kind)}${r.contract.weeklyHours ? ` ${r.contract.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h` : ""}` : <span className="text-warning">Aucun contrat</span>}</td>
                      <td className="num text-right" title={r.contractMonthly ? `Base mensualisée : ${r.contractMonthly.replace(".", ",")} h` : undefined}>{r.contractMin === null ? <span className="text-xs text-muted">Donnée manquante</span> : hh(r.contractMin)}</td>
                      <td className="num text-right font-medium">{hh(r.workedMin)}{r.elsewhereMin > 0 && <span className="block text-[11px] font-normal text-muted">+ {hh(r.elsewhereMin)} ailleurs</span>}{r.elsewhereHidden && <span className="block text-[11px] font-normal text-muted">+ heures dans un autre établissement (hors de votre périmètre)</span>}{r.elsewherePendingMin > 0 && <span className="block text-[11px] font-normal text-muted">{hh(r.elsewherePendingMin)} planifiées ailleurs, à valider</span>}</td>
                      <td className="num text-right">{hh(r.split.comp10)}</td>
                      <td className="num text-right">{hh(r.split.comp25)}</td>
                      <td className="num text-right">{hh(r.split.ot10)}</td>
                      <td className="num text-right">{hh(r.split.ot20)}</td>
                      <td className="num text-right">{hh(r.split.ot50)}</td>
                      <td className="num text-right">{r.meals || "—"}</td>
                      <td className="text-xs">{Object.entries(r.absences).map(([k, n]) => `${absenceShort(k)} ${String(n).replace(".", ",")} j`).join(" · ") || "—"}</td>
                      <td className="num text-right">{r.late.count ? <span className="text-danger" title={`${r.late.count} retard(s)`}>{r.late.count} · {hh(r.late.minutes)}</span> : "—"}</td>
                      <td className="num text-right">{hh(r.breakMin)}</td>
                      <td className="num text-right">{(() => { const t = bonusTotal(r); return t === null ? <span className="text-xs text-muted" title="Montants visibles avec l'accès aux données salariales">n.c.</span> : t === "0.00" ? "—" : `${t.replace(".", ",")} €`; })()}</td>
                      <td className="text-xs text-muted">{[r.days.validated && `${r.days.validated} validé(s)`, r.days.clock && `${r.days.clock} pointé(s)`, r.days.planned && <span key="p" className="text-warning">{r.days.planned} prévu(s)</span>].filter(Boolean).map((x, i) => <span key={i} className="mr-1">{x}</span>)}{r.noShows ? <span className="text-danger"> · {r.noShows} absence(s) injustifiée(s)</span> : null}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {p.rows.some((r) => r.anomalies.length) ? (
                <div className="mt-4 rounded-xl border border-warning/40 bg-warning/5 p-3" data-payroll-anomalies>
                  <p className="mb-1 text-sm font-semibold text-warning">Anomalies non résolues ({p.rows.filter((r) => r.anomalies.length).length} salarié(s))</p>
                  <ul className="space-y-0.5 text-xs">{p.rows.filter((r) => r.anomalies.length).map((r) => <li key={r.employee.id}><span className="font-medium">{r.employee.name}</span> : {r.anomalies.join(", ")}</li>)}</ul>
                  <p className="mt-1 text-xs text-muted">À régler dans <Link href={`/pointeuse/emargement?e=${est.id}`} className="underline">Émargement</Link> avant l&apos;envoi au cabinet ; elles figurent aussi dans les exports.</p>
                </div>
              ) : <p className="mt-4 text-sm font-medium text-success">Aucune anomalie non résolue.</p>}
              <p className="mt-3 text-[11px] text-muted">Tranches de la convention HCR : 36e à 39e heure +10 %, 40e à 43e +20 %, au-delà +50 % ; temps partiel : heures complémentaires +10 % jusqu&apos;au dixième du contrat, +25 % au-delà. Une semaine faite dans plusieurs établissements de la même société est décomptée en entier (« ailleurs ») : les heures majorées reviennent à l&apos;établissement où elles tombent. Non traités : contingent annuel, repos compensateur, modulation, cadres au forfait. À faire vérifier par le cabinet de paie.</p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
