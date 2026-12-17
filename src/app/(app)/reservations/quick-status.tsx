"use client";
import { useActionState } from "react";
import { statusAction } from "./actions";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };

/** Boutons rapides du service : Arrivée, Partie, Non venue (au doigt). */
export function QuickStatus({ id, status, name }: { id: string; status: string; name: string }) {
  const [s, action, pending] = useActionState(statusAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const next: [string, string, string][] =
    status === "arrivee"
      ? [["terminee", "Partie", "border-border"]]
      : status === "confirmee" || status === "en_attente"
        ? [
            ["arrivee", "Arrivée", "border-success/60 text-success"],
            ["no_show", "Non venue", "border-danger/50 text-danger"],
          ]
        : [];
  if (!next.length) return null;
  return (
    <div className="flex shrink-0 flex-col items-end gap-1 max-sm:w-full max-sm:items-start max-sm:pl-[3.75rem]">
      <div className="flex gap-1.5">
        {next.map(([code, label, cls]) => (
          <form key={code} action={action} onSubmit={actionSubmit}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="status" value={code} />
            <button
              type="submit"
              disabled={pending}
              aria-label={`${label} : ${name}`}
              className={`h-11 rounded-btn border bg-surface px-3 text-xs font-semibold shadow-xs touch-manipulation hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9 ${cls}`}
            >
              {label}
            </button>
          </form>
        ))}
      </div>
      {s.status === "error" && (
        <p role="alert" className="text-xs text-danger">
          {s.message}
        </p>
      )}
    </div>
  );
}
