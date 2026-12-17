"use client";
import Link from "next/link";
import { useActionState } from "react";
import { forgotAction, type ForgotState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export function ForgotForm() {
  const [state, action, pending] = useActionState<ForgotState, FormData>(forgotAction, { done: false, error: null });
  const actionSubmit = useKeptSubmit(state, action);
  if (state.done)
    return (
      <div role="status" className="space-y-3 text-sm" data-forgot-done>
        <p>
          Si cette adresse correspond à un compte ALTAIR, un e-mail avec un lien pour choisir un nouveau mot de passe
          vient de partir (valable 1 heure).
        </p>
        <p className="text-muted">
          Rien reçu après quelques minutes ? Vérifiez les indésirables, ou demandez à votre responsable un lien depuis
          Administration › Membres.
        </p>
        <Link href="/login" className="text-accent hover:underline">
          Retour à la connexion
        </Link>
      </div>
    );
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <p className="text-sm text-muted">
        Indiquez l&apos;adresse e-mail de votre compte : vous recevrez un lien pour choisir un nouveau mot de passe.
      </p>
      <div>
        <Label htmlFor="email" required>
          Adresse e-mail
        </Label>
        <Input id="email" name="email" type="email" autoComplete="username" required />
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
        {pending ? "Envoi…" : "Recevoir le lien"}
      </Button>
      <p className="text-center text-sm">
        <Link href="/login" className="text-accent hover:underline">
          Retour à la connexion
        </Link>
      </p>
    </form>
  );
}
