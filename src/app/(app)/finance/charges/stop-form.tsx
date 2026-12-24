import { ActionForm } from "@/components/ui/action-form";
import { Input, buttonClass } from "@/components/ui/primitives";
import { stopExpenseAction } from "./actions";

/** « Arrêter » une charge qui se répète : dernier jour compté, le passé est gardé (C19-047). */
export function StopExpense({
  id,
  start,
  until,
  today,
}: {
  id: string;
  start: string;
  until: string | null;
  today: string;
}) {
  return (
    <details className="max-sm:open:basis-full" data-stop-expense>
      <summary className={buttonClass("ghost", "sm")}>{until ? "Changer la fin" : "Arrêter"}</summary>
      <ActionForm
        action={stopExpenseAction}
        hidden={{ id }}
        submit="Enregistrer la fin"
        className="mt-1 w-64 max-w-full space-y-2 rounded-2xl border border-border bg-surface p-4"
        buttonClass={buttonClass("primary", "sm") + " w-full"}
      >
        <label htmlFor={`stop-${id}`} className="block text-xs text-muted">
          Dernier jour compté
        </label>
        <Input
          id={`stop-${id}`}
          name="lastDay"
          type="date"
          required
          min={start}
          defaultValue={until ?? (today > start ? today : start)}
        />
        <p className="text-xs text-muted">
          Les mois passés ne changent pas. Montant révisé : arrêtez celle-ci la veille, puis ajoutez la nouvelle.
        </p>
      </ActionForm>
    </details>
  );
}
