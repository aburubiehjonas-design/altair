"use client";
import { estCoupureReseau, sansCoupureErreur } from "@/lib/web/coupure-reseau";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { hideUrlToken, useUrlToken } from "@/lib/react/use-url-token";
import { resetAction, resetInfoAction, type ResetState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { PasswordInput, verifierConfirmation } from "@/components/ui/password-input";

/** Le jeton arrive dans le fragment d'URL (#jeton=…) : il n'apparaît jamais dans les journaux du serveur web. */
export function ResetForm() {
  const urlToken = useUrlToken({ onglet: true });
  const token = urlToken ?? "";
  const [loaded, setInfo] = useState<{ name: string; email: string } | null | undefined>(undefined);
  const info = urlToken === null ? null : loaded;
  // Coupure pendant la vérification : le jeton n'est plus dans l'adresse (recharger le perdrait), on propose de refaire.
  const [coupure, setCoupure] = useState(false);
  const [essai, setEssai] = useState(0);
  useEffect(() => {
    if (!token) return;
    hideUrlToken();
    resetInfoAction(token).then(setInfo, (e: unknown) => {
      if (estCoupureReseau(e)) setCoupure(true);
      else setInfo(null);
    });
  }, [token, essai]);
  const [state, action, pending] = useActionState<ResetState, FormData>(sansCoupureErreur(resetAction), {
    error: null,
  });
  const submit = useKeptSubmit(state, action);
  if (info === undefined && coupure) return <CoupureLien onRetry={() => (setCoupure(false), setEssai((n) => n + 1))} />;
  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Vérification du lien…
      </p>
    );
  if (!info)
    return (
      <p role="alert" className="text-sm text-muted">
        Ce lien n&apos;est plus valable (déjà utilisé ou expiré).{" "}
        <Link
          href="/mot-de-passe-oublie"
          className="inline-flex min-h-6 items-center text-accent underline pointer-coarse:min-h-11"
        >
          Refaire une demande
        </Link>
      </p>
    );
  return (
    <form action={action} onSubmit={submit} onInput={verifierConfirmation} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <p className="text-center text-sm text-muted">{info.name} · vos autres appareils seront déconnectés.</p>
      <div>
        <Label htmlFor="email">Identifiant</Label>
        <Input id="email" name="username" value={info.email} readOnly autoComplete="username" className="h-11" />
      </div>
      <div>
        <Label htmlFor="password">Nouveau mot de passe (12 caractères min.)</Label>
        <PasswordInput id="password" name="password" required minLength={12} autoComplete="new-password" />
      </div>
      <div>
        <Label htmlFor="confirm">Confirmation</Label>
        <PasswordInput id="confirm" name="confirm" required autoComplete="new-password" />
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <Button type="submit" className="h-11 w-full pointer-coarse:h-12" disabled={pending}>
        {pending ? "Enregistrement…" : "Enregistrer le mot de passe"}
      </Button>
    </form>
  );
}

/** Lien ouvert sans réseau : message et bouton pour refaire la vérification, le lien reste valable. */
export function CoupureLien({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="space-y-3">
      <p role="alert" className="text-sm text-muted">
        Pas de connexion : le lien n&apos;a pas pu être vérifié. Il reste valable : vérifiez le réseau, puis réessayez.
      </p>
      <Button type="button" variant="secondary" className="h-11 w-full" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}
