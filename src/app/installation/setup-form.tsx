"use client";
import { decoder } from "@/lib/web/decoder";
import { useActionState, useEffect, useState } from "react";
import { setupAction, type SetupState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";
import { sansCoupureErreur } from "@/lib/web/coupure-reseau";

/** Coupure : les champs déjà remplis restent (jamais le mot de passe). */
const saisie = (s: SetupState, f: FormData): SetupState => {
  const v = (k: string) => String(f.get(k) ?? "");
  return { ...s, values: { orgName: v("orgName"), email: v("email"), displayName: v("displayName") } };
};

/** Le jeton arrive dans le fragment d'URL (#jeton=…) : il n'est jamais envoyé dans les journaux du serveur web. */
export function SetupForm() {
  const [token, setToken] = useState("");
  useEffect(() => {
    const read = () => {
      const m = /(?:^#|&)jeton=([^&]+)/.exec(window.location.hash);
      if (m?.[1]) {
        setToken(decoder(m[1]));
        history.replaceState(null, "", window.location.pathname);
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const [state, action, pending] = useActionState<SetupState, FormData>(sansCoupureErreur(setupAction, saisie), {
    error: null,
    values: { orgName: "", email: "", displayName: "" },
  });
  if (!token) {
    return (
      <p role="status" className="text-sm text-muted">
        Ouvrez cette page avec le lien d'installation fourni lors de la mise en place du serveur.
      </p>
    );
  }
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="token" value={token} />
      <div>
        <Label htmlFor="orgName" required>
          Nom de l'organisation
        </Label>
        <Input id="orgName" name="orgName" required placeholder="ex. Groupe AJM" defaultValue={state.values.orgName} />
      </div>
      <div>
        <Label htmlFor="displayName" required>
          Votre nom
        </Label>
        <Input
          id="displayName"
          name="displayName"
          required
          autoComplete="name"
          defaultValue={state.values.displayName}
        />
      </div>
      <div>
        <Label htmlFor="email" required>
          Adresse e-mail
        </Label>
        <Input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="username"
          defaultValue={state.values.email}
        />
      </div>
      <div>
        <Label htmlFor="password" required>
          Mot de passe (12 caractères minimum)
        </Label>
        <Input id="password" name="password" type="password" required autoComplete="new-password" />
      </div>
      <div>
        <Label htmlFor="confirm" required>
          Confirmer le mot de passe
        </Label>
        <Input id="confirm" name="confirm" type="password" required autoComplete="new-password" />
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
        {pending ? "Création…" : "Créer le compte propriétaire"}
      </Button>
    </form>
  );
}
