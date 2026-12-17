"use client";
import { useActionState } from "react";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };

/** Annulation tracée d'un enregistrement HACCP : motif obligatoire, l'enregistrement reste visible. */
export function CancelForm({
  id,
  action,
  label = "Annuler",
}: {
  id: string;
  action: (s: FormState, f: FormData) => Promise<FormState>;
  label?: string;
}) {
  const [s, a, p] = useActionState(action, idle);
  const aSubmit = useKeptSubmit(s, a);
  if (s.status === "success") return <p className="text-xs text-success">{s.message}</p>;
  return (
    <details className="text-left">
      <summary className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-end text-xs text-muted hover:text-danger">
        {label}
      </summary>
      <form action={a} onSubmit={aSubmit} className="mt-2 flex min-w-56 flex-col gap-2">
        <input type="hidden" name="id" value={id} />
        <input
          name="reason"
          required
          minLength={3}
          maxLength={300}
          placeholder="Motif (ex. erreur de saisie)"
          aria-label="Motif de l'annulation"
          className="h-11 rounded-btn border border-border px-3 text-sm text-fg"
        />
        <button
          type="submit"
          disabled={p}
          className="h-11 rounded-btn bg-danger px-3 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:opacity-50"
        >
          {p ? "…" : "Confirmer l'annulation"}
        </button>
        {s.status === "error" && (
          <p className="text-xs text-danger" role="alert">
            {s.message}
          </p>
        )}
      </form>
    </details>
  );
}
