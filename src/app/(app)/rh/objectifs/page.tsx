import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { planningObjectives } from "@/lib/services/planning-strip";
import { formatEUR, Money } from "@/lib/finance";
import { isoWeekNumber, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { saveObjectivesFormAction } from "../../planning/strip-actions";

export const metadata: Metadata = { title: "RH · Objectifs du planning" };

const num = (v: string | null) => (v ? v.replace(/\.00$/, "").replace(".", ",") : "");
const frDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/**
 * RH › Objectifs du planning (v0.369, demande du porteur du 12/12) : les objectifs de la semaine fixés une fois
 * (heures max, productivité minimale, coût max, masse salariale max en %) restent valables les semaines suivantes
 * tant qu'ils ne sont pas changés. Les mêmes cases sont dans le panneau du bas du planning.
 */
export default async function RhObjectivesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis(), monday = mondayOf(today);
  const canManage = hasPermission(s.ctx, "team.manage");
  const { current, history } = await planningObjectives(s.ctx, est.id, today);
  const field = (name: string, label: string, suffix: string, value: string | null, example: string) => (
    <div className="space-y-1">
      <Label htmlFor={`ob-${name}`}>{label}</Label>
      <div className="relative">
        <Input id={`ob-${name}`} name={name} inputMode="decimal" defaultValue={num(value)} placeholder={example} disabled={!canManage} className="pr-14" />
        <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">{suffix}</span>
      </div>
    </div>
  );
  return (
    <RhShell ctx={s.ctx} est={est} ests={scope.establishments} active="objectifs" title="Objectifs du planning"
      description="Fixés une fois, ils restent valables toutes les semaines suivantes tant que vous ne les changez pas. Le panneau du bas du planning les affiche en vert (tenu) ou en rouge (dépassé).">
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,28rem)_1fr]">
        <Card>
          <h2 className="mb-3 text-[15px] font-semibold">Objectifs de la semaine</h2>
          <ActionForm action={saveObjectivesFormAction} hidden={{ establishmentId: est.id }} submit="Enregistrer les objectifs">
            <fieldset className="space-y-1.5" data-period-choice>
              <legend className="text-sm font-medium">Suivre les objectifs</legend>
              <div className="flex gap-2">
                {(["semaine", "mois"] as const).map((v) => (
                  <label key={v} className="flex flex-1 cursor-pointer items-center gap-2 rounded-[10px] border border-border px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                    <input type="radio" name="objectivePeriod" value={v} defaultChecked={current.objectivePeriod === v} disabled={!canManage} />
                    {v === "semaine" ? "À la semaine" : "Au mois"}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted">C&apos;est la période affichée à gauche du panneau du bas du planning.</p>
            </fieldset>
            <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Par semaine</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("maxWeeklyHours", "Heures max", "h", current.maxWeeklyHours, "120")}
              {field("maxWeeklyCost", "Coût max des shifts", "€", current.maxWeeklyCost, "9000")}
            </div>
            <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Par mois</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("maxMonthlyHours", "Heures max", "h", current.maxMonthlyHours, "480")}
              {field("maxMonthlyCost", "Coût max des shifts", "€", current.maxMonthlyCost, "36000")}
            </div>
            <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Semaine et mois</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("minProductivityHt", "Productivité minimale", "€/h", current.minProductivityHt, "60")}
              {field("maxCostPct", "Masse salariale max", "% ventes", current.maxCostPct, "25")}
            </div>
            <div className="space-y-1">
              <Label htmlFor="ob-from">À partir de la semaine du</Label>
              <Input id="ob-from" name="from" type="date" defaultValue={monday} disabled={!canManage} />
              <p className="text-xs text-muted">Semaine {isoWeekNumber(monday)} par défaut. Les semaines d&apos;avant gardent leurs objectifs. Une case vide garde l&apos;objectif actuel.</p>
            </div>
          </ActionForm>
          {!canManage && <p className="mt-2 text-xs text-muted">Lecture seule : seuls les responsables du planning modifient les objectifs.</p>}
        </Card>
        <Card>
          <h2 className="mb-3 text-[15px] font-semibold">Historique</h2>
          {!history.length ? <p className="text-sm text-muted">Aucun objectif fixé pour {est.name}.</p> : (
            <div className="overflow-x-auto">
              <table className={tableClass} data-objectives-history>
                <thead><tr><th>À partir du</th><th>Suivi</th><th>Heures max / sem.</th><th>Coût max / sem.</th><th>Heures max / mois</th><th>Coût max / mois</th><th>Productivité min.</th><th>Masse salariale max</th></tr></thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.effectiveFrom}>
                      <td>{frDay(h.effectiveFrom)} <span className="text-xs text-muted">(S. {isoWeekNumber(h.effectiveFrom)})</span></td>
                      <td>{h.objectivePeriod === "mois" ? "Au mois" : h.objectivePeriod === "semaine" ? "À la semaine" : "—"}</td>
                      <td className="num">{h.maxWeeklyHours ? `${num(h.maxWeeklyHours)} h` : "—"}</td>
                      <td className="num">{h.maxWeeklyCost ? formatEUR(Money.of(h.maxWeeklyCost)) : "—"}</td>
                      <td className="num">{h.maxMonthlyHours ? `${num(h.maxMonthlyHours)} h` : "—"}</td>
                      <td className="num">{h.maxMonthlyCost ? formatEUR(Money.of(h.maxMonthlyCost)) : "—"}</td>
                      <td className="num">{h.minProductivityHt ? `${num(h.minProductivityHt)} €/h` : "—"}</td>
                      <td className="num">{h.maxCostPct ? `${num(h.maxCostPct)} %` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">« — » : objectif inchangé à cette date (celui d&apos;avant continue). <Link href={`/planning?e=${est.id}`} className="text-accent hover:underline">Voir le planning</Link></p>
        </Card>
      </div>
    </RhShell>
  );
}
