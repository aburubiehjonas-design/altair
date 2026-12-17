"use client";
import { useActionState } from "react";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { saveShelfLifeAction } from "../actions";

const idle: FormState = { status: "idle", message: null };

/** Une ligne réglable : durée J+n (et consigne de conservation pour une fiche), enregistrée sans quitter la page. */
export function ShelfRow({
  target,
  id,
  name,
  days,
  storageNote,
  canManage,
}: {
  target: "recipe" | "item" | "thaw";
  id: string;
  name: string;
  days: number | null;
  storageNote?: string | null;
  canManage: boolean;
}) {
  const [s, a, p] = useActionState(saveShelfLifeAction, idle);
  const aSubmit = useKeptSubmit(s, a);
  if (!canManage)
    return (
      <li className="flex items-center justify-between gap-3 py-2.5 text-sm">
        <span>{name}</span>
        <span className="text-muted">
          {days ? `J+${days}` : "Donnée manquante"}
          {storageNote ? ` · ${storageNote}` : ""}
        </span>
      </li>
    );
  return (
    <li className="py-2.5">
      <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2 text-sm">
        <input type="hidden" name="target" value={target} />
        <input type="hidden" name="id" value={id} />
        <span className="min-w-40 flex-1 font-medium text-fg">{name}</span>
        <label className="flex items-center gap-1 text-muted">
          J+
          <input
            name="days"
            defaultValue={days ?? ""}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={2}
            aria-label={`Jours de conservation de ${name}`}
            placeholder="?"
            className="num h-10 w-14 rounded-btn border border-border px-2 text-center text-fg"
          />
        </label>
        {target === "recipe" && (
          <input
            name="storageNote"
            defaultValue={storageNote ?? ""}
            maxLength={120}
            aria-label={`Consigne de conservation de ${name}`}
            placeholder="ex. Entre 0 et 3 °C"
            className="h-10 w-48 rounded-btn border border-border px-3 text-fg"
          />
        )}
        <button
          type="submit"
          disabled={p}
          className="h-10 rounded-btn border border-border bg-surface px-3 font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {p ? "…" : "OK"}
        </button>
        {s.message && (
          <span
            className={`text-xs ${s.status === "success" ? "text-success" : "text-danger"}`}
            role={s.status === "error" ? "alert" : undefined}
          >
            {s.message}
          </span>
        )}
      </form>
    </li>
  );
}
