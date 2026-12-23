"use client";
import { sansCoupureErreur } from "@/lib/web/coupure-reseau";
import { FormPending } from "@/components/ui/form-pending";
import { useActionState } from "react";
import { cancelMfaAction, verifyMfaAction, type MfaState } from "../actions";
import { Button, Input, Label } from "@/components/ui/primitives";

export function MfaForm() {
  const [state, action, pending] = useActionState<MfaState, FormData>(sansCoupureErreur(verifyMfaAction), {
    error: null,
  });
  return (
    <div className="space-y-3">
      <form action={action} className="space-y-4" noValidate>
        <div>
          <Label htmlFor="code" required>
            Code de vérification
          </Label>
          <Input
            id="code"
            name="code"
            autoComplete="one-time-code"
            inputMode="text"
            autoFocus
            required
            maxLength={20}
            placeholder="123 456"
            aria-invalid={!!state.error}
            className="text-center text-lg tracking-[0.3em]"
          />
        </div>
        {state.error && (
          <p
            role="alert"
            className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-medium text-danger"
          >
            {state.error}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Vérification…" : "Valider"}
        </Button>
      </form>
      <form action={cancelMfaAction}>
        <FormPending />
        <button type="submit" className="w-full text-center text-xs text-muted hover:text-fg">
          Revenir à la connexion
        </button>
      </form>
    </div>
  );
}
