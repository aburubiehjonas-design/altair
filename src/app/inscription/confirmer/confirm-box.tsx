"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { CircleCheck, Link2Off } from "lucide-react";
import { hideUrlToken, useUrlToken } from "@/lib/react/use-url-token";
import { confirmAction } from "../actions";
import { AuthResult } from "../auth-result";
import { MESSAGE_COUPURE, estCoupureReseau } from "@/lib/web/coupure-reseau";
import { Button, Label, buttonClass } from "@/components/ui/primitives";
import { PasswordInput } from "@/components/ui/password-input";

/**
 * Le jeton arrive dans le fragment d'URL (#jeton=…) : il n'apparaît jamais dans les journaux du serveur web.
 * La confirmation demande le mot de passe choisi à l'inscription : le lien seul ne suffit pas (un logiciel qui ouvre les liens
 * des e-mails ne la déclenche pas, et une personne qui aurait vu le lien sans connaître le mot de passe non plus).
 */
export function ConfirmBox() {
  const token = useUrlToken({ legacyQuery: true });
  const [result, setResult] = useState<"ok" | "invalid" | "password" | "throttled" | "coupure" | null>(null);
  const [password, setPassword] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    if (token) hideUrlToken();
  }, [token]);
  // Le bouton désactivé pendant l'envoi a perdu le curseur : il revient sur la case à corriger (tour 50).
  useEffect(() => {
    if (result === "password" && !pending) document.getElementById("password")?.focus();
  }, [result, pending]);
  if (token === undefined)
    return (
      <p role="status" className="min-h-72 text-sm text-muted">
        Lecture du lien…
      </p>
    );
  if (result === "ok")
    return (
      <AuthResult
        icon={CircleCheck}
        tone="accent"
        title="Adresse e-mail confirmée : votre compte est actif."
        data-confirm-ok
        actions={
          <Link href="/login?confirme=1" className={buttonClass("primary")}>
            Se connecter
          </Link>
        }
      >
        <p>Connectez-vous avec votre adresse et le mot de passe choisi à l&apos;inscription.</p>
      </AuthResult>
    );
  if (!token || result === "invalid")
    return (
      <AuthResult
        icon={Link2Off}
        tone="warning"
        title="Ce lien n'est plus valable"
        data-confirm-invalid
        actions={
          <>
            <Link href="/inscription/renvoyer" className={buttonClass("primary")}>
              Recevoir un nouveau lien
            </Link>
            <Link href="/login" className={buttonClass("secondary")}>
              Se connecter
            </Link>
          </>
        }
      >
        <p>
          Il a déjà servi, il a plus de 24 heures, il est incomplet ou trop de mots de passe faux l&apos;ont bloqué.
        </p>
        <p>Votre adresse est déjà confirmée ? Connectez-vous. Sinon, demandez un nouveau lien.</p>
      </AuthResult>
    );
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={(ev) => {
        ev.preventDefault();
        // Adresse confirmée et connexion réussie : le serveur redirige vers l'accueil (pas de résultat à afficher).
        // Coupure de réseau : le mot de passe tapé reste dans le champ, un message invite à réessayer.
        start(async () =>
          setResult(
            (
              await confirmAction(token, password).catch((e: unknown) => {
                if (estCoupureReseau(e)) return { result: "coupure" as const };
                throw e;
              })
            )?.result ?? null,
          ),
        );
      }}
    >
      <p>
        Dernière étape : confirmez que cette adresse e-mail est bien la vôtre, avec le mot de passe choisi à
        l&apos;inscription. Vous arriverez ensuite directement sur votre compte.
      </p>
      <div>
        <Label htmlFor="password" required>
          Mot de passe choisi à l&apos;inscription
        </Label>
        <PasswordInput
          id="password"
          name="password"
          autoComplete="current-password"
          required
          maxLength={256}
          aria-invalid={result === "password"}
          aria-describedby={result === "password" ? "password-erreur" : undefined}
          value={password}
          onChange={(ev) => setPassword(ev.target.value)}
        />
      </div>
      {result === "password" && (
        <p
          id="password-erreur"
          role="alert"
          className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-danger"
        >
          Mot de passe incorrect. Si vous avez rempli le formulaire d&apos;inscription plusieurs fois, c&apos;est le mot
          de passe de la dernière fois (le lien du dernier e-mail). Vous pouvez aussi refaire l&apos;inscription.
        </p>
      )}
      {result === "coupure" && (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-warning">
          {MESSAGE_COUPURE}
        </p>
      )}
      {result === "throttled" && (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-warning">
          Trop de tentatives. Réessayez plus tard.
        </p>
      )}
      <Button type="submit" className="w-full" disabled={pending || !password}>
        {pending ? "Confirmation…" : "Confirmer et accéder à mon compte"}
      </Button>
      <p className="text-muted">
        Mot de passe oublié ?{" "}
        <Link href="/inscription" className="text-accent hover:underline">
          Refaites l&apos;inscription
        </Link>{" "}
        avec la même adresse : elle remplace la précédente.
      </p>
    </form>
  );
}
