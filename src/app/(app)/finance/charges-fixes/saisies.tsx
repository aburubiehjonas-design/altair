/** Charges fixes : charges ajoutées à la main. */
import { FormPending } from "@/components/ui/form-pending";
import { Money, formatEUR, recurrenceLabel } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { deleteFixedChargeAction } from "./actions";
import { StopExpense } from "../charges/stop-form";
import { fr, type ChargesDuMois } from "./charges-commun";

export function Saisies({ data, canDelete }: { data: ChargesDuMois; canDelete: boolean }) {
  if (!data.manual.length) return null;
  const replaced = new Set(data.replacedManualIds);
  return (
    <Card className="mt-6">
      <CardTitle hint="Ajoutées à la main. Celles « chaque mois, trimestre ou année » se répètent toutes seules ; une charge « une fois » ne compte que sur ses dates.">
        Saisies à la main
      </CardTitle>
      <ul className="divide-y divide-border" data-manual-fixed>
        {data.manual.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <p className="font-medium [overflow-wrap:anywhere]">{x.label}</p>
              <p className="text-xs text-muted">
                {/* Audit 100/100 C-08 : la fréquence exacte et les dates réellement couvertes. */}
                {x.recurrence === "none"
                  ? `Une fois · du ${fr(x.periodStart)} au ${fr(x.periodEnd)}`
                  : `${recurrenceLabel(x.recurrence)} · depuis le ${fr(x.periodStart)}${x.recurrenceUntil ? `, jusqu'au ${fr(x.recurrenceUntil)}` : ""}`}
                {replaced.has(x.id) ? " · remplacée ce mois-ci par Pennylane" : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-3">
              <span className="font-semibold tabular-nums">{formatEUR(Money.of(x.amountHt))}</span>
              {canDelete && x.recurrence !== "none" && (
                <StopExpense id={x.id} start={x.periodStart} until={x.recurrenceUntil} today={todayParis()} />
              )}
              {canDelete && (
                <details className="max-sm:open:basis-full">
                  <summary className={buttonClass("ghost", "sm")}>Retirer</summary>
                  <form
                    action={deleteFixedChargeAction}
                    className="mt-1 w-56 max-w-full rounded-2xl border border-border bg-surface p-3"
                  >
                    <FormPending />
                    <input type="hidden" name="id" value={x.id} />
                    <p className="mb-2 text-xs text-muted">
                      Elle disparaît aussi des mois passés.
                      {x.recurrence !== "none" && " Pour les garder, utilisez « Arrêter »."}
                    </p>
                    <button className={buttonClass("danger", "sm") + " w-full"}>Confirmer</button>
                  </form>
                </details>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
