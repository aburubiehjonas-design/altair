"use client";
import { useActionState, useState } from "react";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { SELF_CANCEL_MESSAGES } from "@/lib/reservations/self-cancel";
import { cancelAction, type CancelState } from "./actions";

const IDLE: CancelState = { status: "idle", message: null };

export function CancelForm({
  token,
  deadline,
  hasEmail,
}: {
  token: string;
  deadline: string | null;
  hasEmail: boolean;
}) {
  const [state, action, pending] = useActionState(sansCoupure(cancelAction), IDLE);
  const [sure, setSure] = useState(false);
  if (state.status === "done") {
    return (
      <p
        role="status"
        className="rounded-tile border border-success/25 bg-success/8 px-4 py-3 text-sm leading-relaxed text-fg"
        data-cancel-done
      >
        Votre réservation est annulée. Merci de nous avoir prévenus : la table pourra profiter à d&apos;autres clients.
        {hasEmail && " Un e-mail de confirmation vous est envoyé."}
      </p>
    );
  }
  // Déjà annulée : la page est relue après l'annulation (statut juste), le message ci-dessus reste affiché.
  if (!deadline)
    return (
      <p className="rounded-xl bg-surface-2/60 px-4 py-3 text-sm leading-relaxed text-fg" data-cancel-closed>
        {SELF_CANCEL_MESSAGES.deja_annulee}
      </p>
    );
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <p className="text-xs text-muted">Annulation possible en ligne jusqu&apos;au {deadline}.</p>
      {!sure ? (
        <button
          type="button"
          onClick={() => setSure(true)}
          className="inline-flex h-11 w-full items-center justify-center rounded-btn border border-danger/25 bg-danger/8 px-4 text-sm font-semibold text-danger hover:border-danger"
        >
          Annuler ma réservation
        </button>
      ) : (
        <div className="space-y-3 rounded-tile border border-danger/25 bg-danger/8 px-4 py-3">
          <p className="text-sm font-semibold text-fg">
            Confirmer l&apos;annulation ? Elle ne peut pas être reprise en ligne.
          </p>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
              data-cancel-confirm
            >
              {pending ? "Annulation…" : "Oui, annuler"}
            </button>
            <button
              type="button"
              onClick={() => setSure(false)}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Garder ma table
            </button>
          </div>
        </div>
      )}
      <div aria-live="polite">
        {state.status === "error" && state.message && (
          <p role="alert" className="text-sm text-danger">
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
