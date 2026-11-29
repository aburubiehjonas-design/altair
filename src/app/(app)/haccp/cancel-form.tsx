"use client";
import { useActionState } from "react";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };

/** Annulation tracée d'un enregistrement HACCP : motif obligatoire, l'enregistrement reste visible. */
export function CancelForm({ id, action, label = "Annuler" }: { id: string; action: (s: FormState, f: FormData) => Promise<FormState>; label?: string }) {
  const [s, a, p] = useActionState(action, idle);
  const aSubmit = useKeptSubmit(s, a);
  if (s.status === "success") return <p className="text-[11px] text-success">{s.message}</p>;
  return (
    <details className="text-left">
      <summary className="cursor-pointer text-[11px] text-muted hover:text-danger">{label}</summary>
      <form action={a} onSubmit={aSubmit} className="mt-2 flex min-w-56 flex-col gap-2">
        <input type="hidden" name="id" value={id} />
        <input name="reason" required minLength={3} maxLength={300} placeholder="Motif (ex. erreur de saisie)" aria-label="Motif de l'annulation" className="h-8 rounded-md border border-border bg-surface-2 px-2 text-xs" />
        <button type="submit" disabled={p} className="h-8 rounded-md bg-danger/90 px-2 text-xs font-medium text-white disabled:opacity-50">{p ? "…" : "Confirmer l'annulation"}</button>
        {s.status === "error" && <p className="text-[11px] text-danger" role="alert">{s.message}</p>}
      </form>
    </details>
  );
}
