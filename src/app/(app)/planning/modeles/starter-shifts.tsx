"use client";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { STARTER_SHIFTS, starterShiftHours } from "@/lib/team/starter-shifts";
import { buttonClass } from "@/components/ui/primitives";
import { saveStarterTemplatesAction, type ActionState } from "../actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const init: ActionState = { status: "idle", message: null, fieldErrors: {} };

/**
 * Compte neuf (audit « nouveau membre autonome », 21/12/2026) : les horaires courants d'un restaurant cochés d'avance,
 * gardés en un clic. Rien n'est créé sans ce clic ; chacun se modifie ensuite.
 */
export function StarterShifts({ establishmentId }: { establishmentId: string }) {
  const [st, a, p] = useActionState(sansCoupure(saveStarterTemplatesAction), init);
  if (st.status === "success")
    return (
      <p role="status" className="text-sm font-semibold text-success">
        {st.message}
      </p>
    );
  return (
    <form action={a} data-starter-shifts className="rounded-2xl border border-accent/30 bg-accent-soft/40 p-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <p className="text-body font-semibold">Horaires courants, en un clic</p>
      <p className="mt-0.5 text-meta text-muted">Décochez ceux qui ne vous servent pas. Tout se modifie ensuite.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {STARTER_SHIFTS.map((x) => (
          <label
            key={x.code}
            className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 has-[:checked]:border-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
          >
            <input type="checkbox" name="preset" value={x.code} defaultChecked className="peer sr-only" />
            <span
              aria-hidden
              className="grid h-5 w-5 shrink-0 place-items-center rounded border-2 border-border text-white peer-checked:border-accent peer-checked:bg-accent"
            >
              <Check className="h-3 w-3" strokeWidth={3} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{x.name}</span>
              <span className="num block text-xs text-muted">{starterShiftHours(x)}</span>
            </span>
          </label>
        ))}
      </div>
      <button type="submit" disabled={p} className={buttonClass("primary") + " mt-3"}>
        {p ? "Enregistrement…" : "Garder ces horaires"}
      </button>
      {st.status === "error" && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {st.message}
        </p>
      )}
    </form>
  );
}
