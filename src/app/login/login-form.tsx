"use client";
import { estMessageCoupure, sansCoupureErreur } from "@/lib/web/coupure-reseau";
import Link from "next/link";
import { useActionState, useEffect } from "react";
import { loginAction, type LoginState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { PasswordInput } from "@/components/ui/password-input";

/** Connexion (refonte du 20/12/2026) : deux champs de 44 px, « Oublié ? » à côté du libellé, l'erreur sous les champs. */
export function LoginForm({ suite }: { suite?: string | null }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(
    sansCoupureErreur(loginAction, (st, f) => ({ ...st, email: String(f.get("email") ?? "") })),
    { error: null, email: "" },
  );
  const submit = useKeptSubmit(state, action);
  const refused = !!state.error && !estMessageCoupure(state.error);
  // Refus : le bouton désactivé pendant l'envoi a perdu le curseur, il revient sur le mot de passe à retaper.
  useEffect(() => {
    if (refused) document.getElementById("password")?.focus();
  }, [state, refused]);
  return (
    <form action={action} onSubmit={submit} className="space-y-4" noValidate>
      {suite && <input type="hidden" name="suite" value={suite} />}
      <div>
        <Label htmlFor="email">E-mail ou identifiant</Label>
        <Input
          id="email"
          name="email"
          type="text"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          enterKeyHint="next"
          required
          defaultValue={state.email}
          aria-invalid={refused}
          aria-describedby={state.error ? "login-error" : undefined}
          className="h-11"
        />
      </div>
      <div>
        <div className="flex items-baseline justify-between">
          <Label htmlFor="password">Mot de passe</Label>
          <Link
            href="/mot-de-passe-oublie"
            className="text-meta font-medium text-accent hover:underline inline-flex min-h-6 items-center pointer-coarse:min-h-11"
            aria-label="Mot de passe oublié ?"
            data-forgot-link
          >
            Oublié ?
          </Link>
        </div>
        <PasswordInput
          id="password"
          name="password"
          autoComplete="current-password"
          enterKeyHint="go"
          required
          aria-invalid={refused}
          aria-describedby={state.error ? "login-error" : undefined}
        />
      </div>
      {state.error && (
        <p id="login-error" role="alert" className="text-sm text-danger">
          {state.error}
          {state.unverified && (
            <>
              {" "}
              <Link href="/inscription/renvoyer" className="underline">
                Recevoir un nouveau lien
              </Link>
            </>
          )}
        </p>
      )}
      <Button type="submit" className="h-11 w-full pointer-coarse:h-12" disabled={pending}>
        {pending ? "Connexion…" : "Se connecter"}
      </Button>
    </form>
  );
}
