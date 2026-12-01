"use client";
import { useActionState, useEffect, useState } from "react";
import { acceptInviteAction, inviteInfoAction, type WelcomeState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";

/** Le jeton arrive dans le fragment d'URL (#jeton=…) : il n'apparaît jamais dans les journaux du serveur web. */
export function WelcomeForm() {
  const [token, setToken] = useState("");
  const [info, setInfo] = useState<{ name: string; email: string; organization: string } | null | undefined>(undefined);
  useEffect(() => {
    const m = /(?:^#|&)jeton=([^&]+)/.exec(window.location.hash);
    if (m?.[1]) {
      const t = decodeURIComponent(m[1]);
      setToken(t);
      history.replaceState(null, "", window.location.pathname);
      void inviteInfoAction(t).then(setInfo);
    } else setInfo(null);
  }, []);
  const [state, action, pending] = useActionState<WelcomeState, FormData>(acceptInviteAction, { error: null });
  if (info === undefined) return <p role="status" className="text-sm text-muted">Vérification du lien…</p>;
  if (!info) return <p role="alert" className="text-sm text-muted">Ce lien n&apos;est plus valable (déjà utilisé ou expiré). Demandez-en un nouveau à votre responsable.</p>;
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm">Bonjour <strong>{info.name}</strong>, choisissez votre mot de passe pour accéder à l&apos;espace de <strong>{info.organization}</strong>.</p>
      <div><Label htmlFor="email">Identifiant</Label><Input id="email" name="username" value={info.email} readOnly autoComplete="username" /></div>
      <div><Label htmlFor="password" required>Mot de passe (12 caractères minimum, lettres et chiffres)</Label><Input id="password" name="password" type="password" required minLength={12} autoComplete="new-password" /></div>
      <div><Label htmlFor="confirm" required>Confirmer le mot de passe</Label><Input id="confirm" name="confirm" type="password" required autoComplete="new-password" /></div>
      {state.error && <p role="alert" className="rounded-[14px] border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-medium text-danger">{state.error}</p>}
      <Button type="submit" className="w-full" disabled={pending}>{pending ? "Création…" : "Créer mon accès"}</Button>
    </form>
  );
}
