"use client";
import { estMessageCoupure, sansCoupureErreur } from "@/lib/web/coupure-reseau";
import Link from "next/link";
import { useActionState } from "react";
import { forgotAction, type ForgotState } from "./actions";
import { MailCheck } from "lucide-react";
import { AuthResult } from "@/app/inscription/auth-result";
import { EmailInput } from "@/components/ui/email-input";
import { Button, Label, buttonClass } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export function ForgotForm() {
  const [state, action, pending] = useActionState<ForgotState, FormData>(sansCoupureErreur(forgotAction), {
    done: false,
    error: null,
  });
  const actionSubmit = useKeptSubmit(state, action);
  if (state.done)
    return (
      <AuthResult
        icon={MailCheck}
        tone="accent"
        title="Regardez vos e-mails"
        data-forgot-done
        actions={
          <Link href="/login" className={buttonClass("primary")}>
            Retour à la connexion
          </Link>
        }
      >
        <p>Si ce compte existe, un lien vient de partir à son adresse e-mail (valable 1 heure).</p>
        <p>Rien reçu ? Regardez les indésirables ou demandez un lien à votre responsable.</p>
      </AuthResult>
    );
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <p className="text-center text-sm text-muted">Recevez un lien pour en choisir un nouveau.</p>
      <div>
        <Label htmlFor="email">E-mail ou identifiant</Label>
        {/* « gmial.com » : la réponse est la même que l'adresse existe ou non, la faute se voit donc avant l'envoi (C09-173). */}
        <EmailInput
          id="email"
          name="email"
          type="text"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          autoComplete="username"
          enterKeyHint="send"
          required
          aria-invalid={!!state.error && !estMessageCoupure(state.error)}
          aria-describedby={state.error ? "email-erreur" : undefined}
          className="h-11"
        />
      </div>
      {state.error && (
        <p id="email-erreur" role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <Button type="submit" className="h-11 w-full pointer-coarse:h-12" disabled={pending}>
        {pending ? "Envoi…" : "Recevoir le lien"}
      </Button>
      <p className="text-center text-sm">
        <Link
          href="/login"
          className="text-accent hover:underline inline-flex min-h-6 items-center pointer-coarse:min-h-11"
        >
          Retour à la connexion
        </Link>
      </p>
    </form>
  );
}
