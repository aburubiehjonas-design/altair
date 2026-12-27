"use client";
import { deLieu } from "@/lib/format/lieu";
import { estCoupureReseau, sansCoupureErreur } from "@/lib/web/coupure-reseau";
import { CoupureLien } from "@/app/reinitialiser/reset-form";
import Link from "next/link";
import { Link2Off } from "lucide-react";
import { AuthResult } from "@/app/inscription/auth-result";
import { DejaConnecte, type Connecte } from "@/app/inscription/deja-connecte";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { hideUrlToken, useUrlToken } from "@/lib/react/use-url-token";
import { acceptInviteAction, inviteInfoAction, type WelcomeState } from "./actions";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { PasswordInput, verifierConfirmation } from "@/components/ui/password-input";
import { Button, Input, Label, buttonClass } from "@/components/ui/primitives";

type LinkStatus = Awaited<ReturnType<typeof inviteInfoAction>>;

/** Lien inutilisable : jamais d'impasse, toujours un chemin vers la connexion (v0.530). */
function DeadLink({ status }: { status: "expired" | "invalid" | "missing" }) {
  return (
    <AuthResult
      icon={Link2Off}
      tone="warning"
      title={status === "expired" ? "Ce lien a expiré ou a été remplacé" : "Ce lien est incomplet ou inconnu"}
      data-lien-mort
      actions={
        <>
          <Link href="/login" className={buttonClass("primary")}>
            Se connecter
          </Link>
          <Link href="/mot-de-passe-oublie" className={buttonClass("secondary")}>
            Mot de passe oublié ?
          </Link>
        </>
      }
    >
      <p>
        {status === "expired"
          ? "Si vous avez déjà choisi votre mot de passe, connectez-vous. Sinon, demandez un nouveau lien à votre responsable."
          : "Ouvrez-le directement depuis l'e-mail reçu, ou connectez-vous si votre accès est déjà créé."}
      </p>
    </AuthResult>
  );
}

/** Le jeton arrive dans le fragment d'URL (#jeton=…) : il n'apparaît jamais dans les journaux du serveur web. */
export function WelcomeForm({ connecte }: { connecte: Connecte }) {
  const urlToken = useUrlToken({ onglet: true });
  const token = urlToken ?? "";
  const router = useRouter();
  const [loaded, setLoaded] = useState<LinkStatus | undefined>(undefined);
  const [coupure, setCoupure] = useState(false);
  const [essai, setEssai] = useState(0);
  useEffect(() => {
    if (!token) return;
    hideUrlToken();
    inviteInfoAction(token).then(
      (r) => {
        // Accès déjà créé : la page de connexion habituelle, pas un message d'erreur.
        if (r.status === "active") router.replace("/login?acces=actif");
        setLoaded(r);
      },
      (e: unknown) => {
        if (estCoupureReseau(e)) setCoupure(true);
        else setLoaded({ status: "invalid" });
      },
    );
  }, [token, router, essai]);
  const [state, action, pending] = useActionState<WelcomeState, FormData>(sansCoupureErreur(acceptInviteAction), {
    error: null,
  });
  const submit = useKeptSubmit(state, action);
  if (urlToken === null) return <DeadLink status="missing" />;
  if (loaded === undefined && coupure)
    return <CoupureLien onRetry={() => (setCoupure(false), setEssai((n) => n + 1))} />;
  if (loaded === undefined || loaded.status === "active")
    return (
      <p role="status" className="min-h-72 text-sm text-muted">
        Vérification du lien…
      </p>
    );
  if (loaded.status !== "ok") return <DeadLink status={loaded.status} />;
  const info = loaded.info;
  return (
    <form action={action} onSubmit={submit} onInput={verifierConfirmation} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <DejaConnecte connecte={connecte} pour={info} />
      <p className="text-sm">
        Bonjour <strong>{info.name}</strong>, choisissez votre mot de passe pour accéder à l&apos;espace{" "}
        <strong>{deLieu(info.organization)}</strong>.
      </p>
      <div>
        <Label htmlFor="email">Identifiant</Label>
        <Input id="email" name="username" value={info.email} readOnly autoComplete="username" />
      </div>
      <div>
        <Label htmlFor="password" required>
          Mot de passe (12 caractères minimum)
        </Label>
        <PasswordInput
          id="password"
          name="password"
          required
          minLength={12}
          autoComplete="new-password"
          aria-describedby="pw-aide"
        />
        <p id="pw-aide" className="mt-1 text-xs text-muted">
          Par exemple trois mots sans rapport entre eux.
        </p>
      </div>
      <div>
        <Label htmlFor="confirm" required>
          Confirmer le mot de passe
        </Label>
        <PasswordInput id="confirm" name="confirm" required autoComplete="new-password" />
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
        {pending ? "Création…" : "Créer mon accès"}
      </Button>
    </form>
  );
}
