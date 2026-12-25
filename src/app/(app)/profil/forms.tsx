"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { useActionState, useRef, useState } from "react";
import { adresseProche } from "@/lib/format/adresse-proche";
import { useChanged } from "@/lib/react/use-changed";
import { useRouter } from "next/navigation";
import {
  changeLoginAction,
  changePasswordAction,
  disableMfaAction,
  enrollAction,
  regenerateCodesAction,
  type CodesState,
  type EnrollState,
  type FormState,
} from "./actions";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { PasswordInput, verifierConfirmation } from "@/components/ui/password-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
function Result({ s }: { s: FormState }) {
  return (
    <div aria-live="polite">
      {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
    </div>
  );
}

/** Compte des envois réussis : sert de clé au formulaire, vidé après chaque succès. */
function useSuccessRound(s: { status: string }): number {
  const [round, setRound] = useState(0);
  if (useChanged(s) && s.status === "success") setRound((r) => r + 1);
  return round;
}

/** `email` : range le nouveau mot de passe sous le bon compte dans le gestionnaire de mots de passe. */
export function PasswordForm({ email }: { email: string }) {
  const [s, a, p] = useActionState(sansCoupure(changePasswordAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  const round = useSuccessRound(s);
  return (
    <form action={a} onSubmit={aSubmit} onInput={verifierConfirmation} className="space-y-3" key={round}>
      <input type="text" name="username" autoComplete="username" value={email} hidden readOnly />
      <div>
        <Label htmlFor="pw-cur" required>
          Mot de passe actuel
        </Label>
        <PasswordInput id="pw-cur" name="current" autoComplete="current-password" required />
      </div>
      <div>
        <Label htmlFor="pw-new" required>
          Nouveau mot de passe
        </Label>
        <PasswordInput
          id="pw-new"
          name="next"
          autoComplete="new-password"
          required
          minLength={12}
          aria-describedby="pw-hint"
        />
      </div>
      <p id="pw-hint" className="text-xs text-muted">
        Au moins 12 caractères. Par exemple trois mots sans rapport entre eux.
      </p>
      <div>
        <Label htmlFor="pw-conf" required>
          Confirmer le nouveau mot de passe
        </Label>
        <PasswordInput id="pw-conf" name="confirm" autoComplete="new-password" required />
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Changer le mot de passe"}
      </Button>
      <Result s={s} />
    </form>
  );
}

/** E-mail et nom d'utilisateur de connexion (v0.303), sans lien de validation ; mot de passe actuel redemandé. */
export function LoginForm({ email, username }: { email: string; username: string | null }) {
  const [s, a, p] = useActionState(sansCoupure(changeLoginAction), idle);
  const champ = useRef<HTMLInputElement>(null);
  const [proche, setProche] = useState<string | null>(null);
  const aSubmit = useKeptSubmit(s, a);
  const round = useSuccessRound(s);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3" data-login-form key={round}>
      <input type="hidden" name={CHAMPS_LUS} value={champsLus({ email, username })} />
      <div>
        <Label htmlFor="lg-email" required>
          E-mail de connexion
        </Label>
        <Input
          ref={champ}
          id="lg-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={email}
          aria-describedby="lg-proche"
          onChange={(e) => setProche(adresseProche(e.target.value))}
        />
        <div id="lg-proche" aria-live="polite">
          {proche && (
            <button
              type="button"
              className="mt-1 min-h-6 text-left text-sm font-medium text-accent underline [overflow-wrap:anywhere] pointer-coarse:min-h-11"
              data-email-proche
              onClick={() => {
                champ.current!.value = proche;
                setProche(null);
                champ.current!.focus();
              }}
            >
              Vouliez-vous dire {proche} ?
            </button>
          )}
        </div>
      </div>
      <div>
        <Label htmlFor="lg-user">Nom d&apos;utilisateur (facultatif)</Label>
        <Input
          id="lg-user"
          name="username"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          defaultValue={username ?? ""}
          placeholder="ex. camille"
          aria-describedby="lg-hint"
        />
      </div>
      <p id="lg-hint" className="text-xs text-muted">
        Pour vous connecter avec lui au lieu de l&apos;e-mail. Minuscules, chiffres, point ou tiret. Laissez vide pour
        n&apos;utiliser que l&apos;e-mail.
      </p>
      <div>
        <Label htmlFor="lg-cur" required>
          Mot de passe actuel
        </Label>
        <PasswordInput id="lg-cur" name="current" autoComplete="current-password" required />
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer l'identifiant"}
      </Button>
      <Result s={s} />
    </form>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const router = useRouter();
  const [noted, setNoted] = useState(false);
  const text = codes.join("\n");
  if (noted) return <p className="text-sm text-muted">Codes de secours enregistrés. Ils ne sont plus affichés.</p>;
  return (
    <div className="space-y-3">
      <Alert tone="warning" title="Notez ces codes de secours maintenant">
        Ils ne seront plus jamais affichés. Chacun permet une connexion si vous perdez votre téléphone. Rangez-les hors
        de l&apos;ordinateur (papier, coffre-fort de mots de passe).
      </Alert>
      <ol className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-surface-2/60 p-4 font-mono text-sm sm:grid-cols-5">
        {codes.map((c) => (
          <li key={c} className="num">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <a
          className="text-xs text-accent hover:underline"
          download="altair-codes-de-secours.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent("Codes de secours ALTAIR (usage unique)\n\n" + text + "\n")}`}
        >
          Télécharger les codes (.txt)
        </a>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setNoted(true);
            router.refresh();
          }}
        >
          J&apos;ai noté mes codes
        </Button>
      </div>
    </div>
  );
}

export function EnrollMfa({ pending }: { pending: { secret: string; qrSvg: string } | null }) {
  const init: EnrollState = pending
    ? { step: "scan", status: "idle", message: null, ...pending }
    : { step: "start", status: "idle", message: null };
  const [s, a, p] = useActionState(sansCoupure(enrollAction), init);
  const aSubmit = useKeptSubmit(s, a);
  if (s.step === "codes" && s.codes)
    return (
      <div className="space-y-3">
        <Result s={s} />
        <RecoveryCodes codes={s.codes} />
      </div>
    );
  if (s.step === "scan" && s.qrSvg && s.secret) {
    return (
      <div className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>
            Ouvrez une application d&apos;authentification (Google Authenticator, Microsoft Authenticator, 1Password…).
          </li>
          <li>Scannez ce QR code, ou saisissez la clé à la main.</li>
          <li>Entrez le code à 6 chiffres affiché pour confirmer.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-4">
          {/* SVG produit côté serveur par la bibliothèque qrcode à partir de l'URI otpauth : aucun contenu utilisateur. */}
          <div
            className="h-44 w-44 rounded-xl border border-border bg-white p-2 shadow-xs"
            role="img"
            aria-label="QR code de la double authentification"
            dangerouslySetInnerHTML={{ __html: s.qrSvg }}
          />
          <div className="min-w-0">
            <p className="text-xs text-muted">Clé à saisir manuellement</p>
            <p className="num break-all font-mono text-sm">{s.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
          </div>
        </div>
        <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="intent" value="confirm" />
          <div>
            <Label htmlFor="mfa-code" required>
              Code à 6 chiffres
            </Label>
            <Input
              id="mfa-code"
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={7}
              required
              className="w-36 text-center tracking-[0.25em]"
            />
          </div>
          <Button type="submit" size="sm" disabled={p}>
            {p ? "Vérification…" : "Activer"}
          </Button>
          <Button type="submit" size="sm" variant="ghost" name="intent" value="cancel" formNoValidate>
            Annuler
          </Button>
        </form>
        <Result s={s} />
      </div>
    );
  }
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <input type="hidden" name="intent" value="begin" />
      <input type="text" name="username" autoComplete="username" hidden readOnly />
      <div>
        <Label htmlFor="mfa-pw" required>
          Mot de passe actuel
        </Label>
        <PasswordInput id="mfa-pw" name="password" autoComplete="current-password" required />
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Préparation…" : "Configurer la double authentification"}
      </Button>
      <Result s={s} />
    </form>
  );
}

export function RegenerateCodes() {
  const [s, a, p] = useActionState<CodesState, FormData>(sansCoupure(regenerateCodesAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  if (s.codes) return <RecoveryCodes codes={s.codes} />;
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-end gap-2">
      <div>
        <Label htmlFor="rc-pw" required>
          Mot de passe actuel
        </Label>
        <PasswordInput id="rc-pw" name="password" autoComplete="current-password" required />
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={p}>
        Générer de nouveaux codes
      </Button>
      <div className="w-full">
        <Result s={s} />
      </div>
    </form>
  );
}

export function DisableMfa() {
  const [s, a, p] = useActionState(sansCoupure(disableMfaAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-end gap-2">
      <div>
        <Label htmlFor="dis-pw" required>
          Mot de passe actuel
        </Label>
        <PasswordInput id="dis-pw" name="password" autoComplete="current-password" required />
      </div>
      <Button type="submit" size="sm" variant="danger" disabled={p}>
        Désactiver
      </Button>
      <div className="w-full">
        <Result s={s} />
      </div>
    </form>
  );
}
