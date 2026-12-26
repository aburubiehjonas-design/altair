"use client";
import { estMessageCoupure, sansCoupureErreur } from "@/lib/web/coupure-reseau";
import Link from "next/link";
import { useActionState } from "react";
import { MailCheck } from "lucide-react";
import { resendAction, type ResendState } from "../actions";
import { EmailInput } from "@/components/ui/email-input";
import { Button, Label, buttonClass } from "@/components/ui/primitives";
import { AuthResult } from "../auth-result";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export function ResendForm() {
  const [state, action, pending] = useActionState<ResendState, FormData>(sansCoupureErreur(resendAction), {
    done: false,
    error: null,
  });
  const submit = useKeptSubmit(state, action);
  if (state.done)
    return (
      <AuthResult
        icon={MailCheck}
        tone="accent"
        title="Regardez vos e-mails"
        data-resend-done
        actions={
          <Link href="/login" className={buttonClass("primary")}>
            Aller à la connexion
          </Link>
        }
      >
        <p>
          Si un compte attend la confirmation de cette adresse, un nouveau lien vient de partir (valable 24 heures). Les
          liens précédents ne fonctionnent plus.
        </p>
        <p>Pour éviter les abus, 3 liens au plus sont envoyés par heure.</p>
      </AuthResult>
    );
  return (
    <form action={action} onSubmit={submit} className="space-y-4">
      <p className="text-center text-sm text-muted">Indiquez l&apos;adresse e-mail utilisée à l&apos;inscription.</p>
      <div>
        <Label htmlFor="email" required>
          Adresse e-mail
        </Label>
        <EmailInput
          id="email"
          name="email"
          autoComplete="email"
          required
          maxLength={200}
          aria-invalid={!!state.error && !estMessageCoupure(state.error)}
          aria-describedby={state.error ? "email-erreur" : undefined}
        />
      </div>
      {state.error && (
        <p
          id="email-erreur"
          role="alert"
          className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger"
        >
          {state.error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Envoi…" : "Recevoir un nouveau lien"}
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
