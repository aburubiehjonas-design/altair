import { Money, formatEUR } from "@/lib/finance";
import type { MinimumProgress } from "@/lib/purchasing/order-progress";

const BAR: Record<MinimumProgress["tone"], string> = { danger: "bg-danger", warning: "bg-warning", success: "bg-success" };

/** Barre du minimum de commande : rouge → orange → vert, avec le montant qui manque. */
export function MinimumBar({ progress, min, className = "" }: { progress: MinimumProgress; min: string; className?: string }) {
  const done = progress.tone === "success";
  return (
    <div className={className} data-minimum-bar={progress.tone}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">Minimum {formatEUR(Money.of(min))} HT</span>
        <span className={done ? "font-semibold text-success" : progress.tone === "danger" ? "font-semibold text-danger" : "font-semibold text-warning"}>
          {done ? "Minimum atteint" : `Il manque ${formatEUR(Money.of(progress.missing))}`}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Progression vers le minimum de commande" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.pct}>
        <div className={`h-full rounded-full transition-[width] duration-300 ${BAR[progress.tone]}`} style={{ width: `${Math.max(progress.pct, 2)}%` }} />
      </div>
    </div>
  );
}
