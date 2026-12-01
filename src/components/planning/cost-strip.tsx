import { Money, formatEUR, type StripCell } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { fmtHours, shortDate } from "@/lib/team/planning";
import type { planningCostStrip } from "@/lib/services/planning-strip";
import { saveDayBudgetsAction } from "@/app/(app)/planning/strip-actions";

type Strip = Awaited<ReturnType<typeof planningCostStrip>>;
const DAYS = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];
const SOURCE: Record<string, string> = { jour: "saisi", semaine: "CA prévu de la semaine réparti", prevision: "prévision ALTAIR (même jour de semaine, réservations)", mois: "budget du mois ÷ jours", "n-1": "ventes N-1 (même jour de semaine)" };
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const num = (v: string) => v.replace(/\.00$/, "").replace(".", ",");

/** Bandeau du planning (FIN-PAYROLL-009 à 011) : recalculé à chaque affichage, donc à chaque modification de shift. */
export function CostStrip({ strip, establishmentId, canManage }: { strip: Strip; establishmentId: string; canManage: boolean }) {
  const cols = [{ key: "week", label: "Semaine", cell: strip.week }, ...strip.days.map((d, i) => ({ key: d.date, label: `${DAYS[i]} ${shortDate(d.date)}`, cell: d as StripCell }))];
  return (
    <section aria-label="Coût et productivité du planning" data-section="planning-strip" className="mb-6 overflow-x-auto rounded-[var(--radius-card)] border border-border bg-surface shadow-xs">
      <table className="w-full min-w-[960px] border-collapse text-xs [&_td]:border-l [&_td]:border-border/60 [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-medium">
        <thead><tr className="border-b border-border bg-surface-2/70 text-muted">
          <th className="w-40 text-muted"><span className="sr-only">Indicateur</span></th>
          {cols.map((c) => <th key={c.key} className={cn("num", c.key === "week" && "bg-surface-2")}>{c.label}</th>)}
        </tr></thead>
        <tbody>
          <Row label="Ventes budgétées (HT)" cols={cols} render={(c) => c.budget ? <span title={`Source : ${SOURCE[c.budget.source]}`}>{eur(c.budget.value)}</span> : <span className="text-muted">Donnée manquante</span>} />
          <Row label="Heures planifiées" cols={cols} render={(c) => (
            <>
              <span className={cn("font-medium", c.overHours && "text-danger")}>{fmtHours(c.plannedMinutes)}</span>
              {c.maxMinutes !== null && <span className="block text-muted">/ {fmtHours(c.maxMinutes)} max</span>}
              {c.extraMinutes > 0 && <span className="block text-warning">{fmtHours(c.extraMinutes)} supp.</span>}
            </>
          )} />
          <Row label="Productivité" cols={cols} render={(c) => (
            <>
              <span className={cn("font-medium", c.underProductivity && "text-danger")}>{c.productivity ? `${num(c.productivity)} €/h` : "—"}</span>
              {strip.minProductivity && <span className="block text-muted">/ {num(strip.minProductivity)} €/h min.</span>}
            </>
          )} />
          <Row label="Coût estimé des shifts" cols={cols} render={(c) => (
            <>
              <span className="font-medium" title={c.loaded ? "Charges patronales comprises (coefficient à valider par l'expert-comptable)" : "Brut : coefficient de charges non renseigné"}>{c.cost ? `${eur(c.cost)}${c.loaded ? "" : " brut"}` : c.plannedMinutes ? "Donnée manquante" : "—"}</span>
              {c.extraCost && <span className="block text-warning">{eur(c.extraCost)} supp.</span>}
            </>
          )} />
          <Row label="Coût des shifts en % des ventes" cols={cols} render={(c) => (
            <>
              <span className={cn("font-medium", c.overCostPct && "text-danger")}>{c.costPct ? `${num(c.costPct)} %` : "—"}</span>
              {strip.maxCostPct && <span className="block text-muted">/ {num(strip.maxCostPct)} % max</span>}
            </>
          )} />
        </tbody>
      </table>
      <div className="space-y-1.5 border-t border-border px-4 py-3 text-[11px] leading-relaxed text-muted">
        <p>Contrat de chaque salarié, heures au-delà du contrat majorées (temps partiel +10 % / +25 %, HCR +10 % / +20 % / +50 %), charges patronales du coefficient saisi : estimation à valider par l&apos;expert-comptable, ce n&apos;est pas la paie. Heures max = ventes budgétées ÷ productivité minimale ; % max = seuil d&apos;alerte de Finance › Masse salariale.</p>
        {strip.warnings.map((w) => <p key={w} className="text-warning">{w}</p>)}
        {canManage && (
          <details>
            <summary className="cursor-pointer font-medium text-accent hover:underline">Ventes budgétées par jour (facultatif)</summary>
            <ActionForm action={saveDayBudgetsAction} hidden={{ establishmentId, week: strip.monday }} submit="Enregistrer" className="mt-2 space-y-2" buttonClass="h-8 rounded-[10px] border border-border px-3 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50">
              <p>Sans saisie, ALTAIR reprend le CA prévu de la semaine (réparti selon N-1), sinon sa prévision (Finance › Prévisions), sinon le budget du mois, sinon les ventes N-1. Laisser vide pour revenir au calcul automatique.</p>
              <div className="flex flex-wrap gap-2">
                {strip.days.map((d, i) => (
                  <label key={d.date} className="flex flex-col gap-1">
                    <span>{DAYS[i]} {shortDate(d.date)}</span>
                    <input name={`d_${d.date}`} inputMode="decimal" defaultValue={strip.dayInputs[d.date]?.replace(".", ",") ?? ""} placeholder={d.budget ? num(d.budget.value) : ""}
                      className="h-8 w-24 rounded-[10px] border border-border px-2 text-xs text-fg" aria-label={`Ventes budgétées du ${shortDate(d.date)}`} />
                  </label>
                ))}
              </div>
            </ActionForm>
          </details>
        )}
      </div>
    </section>
  );
}

function Row({ label, cols, render }: { label: string; cols: { key: string; cell: StripCell }[]; render: (c: StripCell) => React.ReactNode }) {
  return (
    <tr className="border-b border-border/60 align-top">
      <th scope="row" className="text-muted">{label}</th>
      {cols.map((c) => <td key={c.key} className={cn("num", c.key === "week" && "bg-surface-2")}>{render(c.cell)}</td>)}
    </tr>
  );
}
