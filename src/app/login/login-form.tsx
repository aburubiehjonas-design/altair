"use client";
import Link from "next/link";
import { useActionState } from "react";
import { loginAction, type LoginState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";

export function LoginForm({ suite }: { suite?: string | null }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, { error: null, email: "" });
  return (
    <form action={action} className="space-y-4" noValidate>
      {suite && <input type="hidden" name="suite" value={suite} />}
      <div>
        <Label htmlFor="email" required>
          E-mail ou nom d&apos;utilisateur
        </Label>
        <Input
          id="email"
          name="email"
          type="text"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="username"
          required
          defaultValue={state.email}
          aria-invalid={!!state.error}
        />
      </div>
      <div>
        <Label htmlFor="password" required>
          Mot de passe
        </Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={!!state.error}
        />
      </div>
      {state.error && (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">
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
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Connexion…" : "Se connecter"}
      </Button>
    </form>
  );
}
