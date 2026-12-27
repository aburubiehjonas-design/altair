import { Money, formatEUR } from "@/lib/finance";
import { budgetGauge, type CostCenter } from "@/lib/purchasing/cost-centers";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";

/** Budget d'un poste envoyé à l'écran (chaînes, sérialisables). budget null = pas de budget réglé. */
export type PosteBudgetView = {
  costCenter: CostCenter;
  label: string;
  budget: string | null;
  spent: string;
  pending: string;
  pendingCount: number;
  unpricedCount: number;
};

const TONE = { ok: "bg-success", attention: "bg-warning", depasse: "bg-danger", sans_budget: "bg-border" } as const;

/** Jauge du budget de la semaine d'un poste : engagé (plein) + panier (hachuré) sur le budget. */
export function BudgetBar({
  b,
  adding = "0",
  compact = false,
  className,
}: {
  b: PosteBudgetView;
  adding?: string;
  compact?: boolean;
  className?: string;
}) {
  const g = budgetGauge(b.budget ? Money.of(b.budget) : null, Money.of(b.spent), Money.of(b.pending), Money.of(adding));
  if (!g.budget) return null;
  const pctOf = (m: Money) => Math.min(100, Number(m.amount.div(g.budget!.amount).times(100).toFixed(1)));
  const spentPct = pctOf(g.spent),
    afterPct = pctOf(g.after);
  return (
    <div className={cn("min-w-0", className)} data-budget-bar={b.costCenter} data-budget-state={g.state}>
      <div className="flex items-baseline justify-between gap-2 text-meta">
        <span className="font-semibold">
          {b.label}
          {compact ? "" : " · semaine"}
        </span>
        <span className={cn("num", g.state === "depasse" ? "font-bold text-danger" : "text-muted")}>
          {formatEUR(g.after)} / {formatEUR(g.budget)}
        </span>
      </div>
      <div
        className="relative mt-1 h-2 overflow-hidden rounded-full bg-surface-2"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, g.pct ?? 0)}
        aria-label={`Budget ${b.label}`}
      >
        <div className={cn("absolute inset-y-0 left-0 opacity-50", TONE[g.state])} style={{ width: `${afterPct}%` }} />
        <div className={cn("absolute inset-y-0 left-0", TONE[g.state])} style={{ width: `${spentPct}%` }} />
      </div>
      {!compact && (
        <p className={cn("mt-1 text-xs", g.state === "depasse" ? "text-danger" : "text-muted")}>
          {g.state === "depasse" ? (
            <>
              Dépassé de <b className="num">{formatEUR(g.left!.negate())}</b>
            </>
          ) : (
            <>
              Reste <span className="num">{formatEUR(g.left!)}</span>
            </>
          )}
          {b.pendingCount > 0 && <> · {b.pendingCount} à valider</>}
          {b.unpricedCount > 0 && (
            <span className="block text-muted">
              Prix à confirmer dans {pluriel(b.unpricedCount, "commande")} : montant incomplet.
            </span>
          )}
        </p>
      )}
    </div>
  );
}
