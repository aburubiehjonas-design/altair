"use client";
import { useActionState, useState } from "react";
import { cancelAction, type CancelState } from "./actions";

const IDLE: CancelState = { status: "idle", message: null };

export function CancelForm({ token, deadline }: { token: string; deadline: string }) {
  const [state, action, pending] = useActionState(cancelAction, IDLE);
  const [sure, setSure] = useState(false);
  if (state.status === "done") {
    return <p role="status" className="rounded-xl bg-surface-2 px-4 py-3 text-sm" data-cancel-done>Votre réservation est annulée. Merci de nous avoir prévenus : la table pourra profiter à d&apos;autres clients. Un e-mail de confirmation vous est envoyé.</p>;
  }
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <p className="text-xs text-muted">Annulation possible en ligne jusqu&apos;au {deadline}.</p>
      {!sure ? (
        <button type="button" onClick={() => setSure(true)} className="inline-flex h-11 w-full items-center justify-center rounded-xl border border-danger/50 px-4 text-sm font-semibold text-danger hover:bg-danger/5">Annuler ma réservation</button>
      ) : (
        <div className="space-y-2 rounded-xl border border-danger/40 p-3">
          <p className="text-sm font-medium">Confirmer l&apos;annulation ? Elle ne peut pas être reprise en ligne.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-danger px-4 text-sm font-semibold text-white disabled:opacity-50" data-cancel-confirm>{pending ? "Annulation…" : "Oui, annuler"}</button>
            <button type="button" onClick={() => setSure(false)} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-border px-4 text-sm">Garder ma table</button>
          </div>
        </div>
      )}
      <div aria-live="polite">{state.status === "error" && state.message && <p role="alert" className="text-sm text-danger">{state.message}</p>}</div>
    </form>
  );
}
