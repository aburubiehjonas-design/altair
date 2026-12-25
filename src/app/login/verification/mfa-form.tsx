"use client";
import { sansCoupureErreur } from "@/lib/web/coupure-reseau";
import { FormPending } from "@/components/ui/form-pending";
import { useActionState, useState } from "react";
import { cancelMfaAction, verifyMfaAction, type MfaState } from "../actions";
import { Button, Input, Label } from "@/components/ui/primitives";

const link =
  "inline-flex min-h-6 w-full items-center justify-center text-center text-sm font-medium pointer-coarse:min-h-11";

/** Code du téléphone (clavier à chiffres) ou, téléphone perdu, code de secours (clavier à lettres). */
export function MfaForm() {
  const [state, action, pending] = useActionState<MfaState, FormData>(sansCoupureErreur(verifyMfaAction), {
    error: null,
  });
  const [backup, setBackup] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-center text-sm text-muted" id="code-aide">
        {backup
          ? "Tapez un des codes notés à l'activation. Chacun sert une seule fois."
          : "Ouvrez l'application d'authentification de votre téléphone et tapez le code affiché pour ALTAIR."}
      </p>
      <form action={action} className="space-y-4" noValidate>
        <div>
          <Label htmlFor="code" required>
            {backup ? "Code de secours" : "Code à 6 chiffres"}
          </Label>
          <Input
            key={backup ? "secours" : "telephone"}
            id="code"
            name="code"
            autoComplete={backup ? "off" : "one-time-code"}
            inputMode={backup ? "text" : "numeric"}
            autoCapitalize={backup ? "characters" : undefined}
            spellCheck={false}
            enterKeyHint="go"
            autoFocus
            required
            maxLength={20}
            placeholder={backup ? "ABCDE-FGHJK" : "123 456"}
            aria-invalid={!!state.error}
            aria-describedby="code-aide"
            className={`h-12 text-center text-lg ${backup ? "tracking-[0.15em]" : "tracking-[0.3em]"}`}
          />
        </div>
        {state.error && (
          <p
            role="alert"
            className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-medium text-danger"
          >
            {state.error}
          </p>
        )}
        <Button type="submit" className="h-11 w-full pointer-coarse:h-12" disabled={pending}>
          {pending ? "Vérification…" : "Valider"}
        </Button>
      </form>
      <button type="button" className={`${link} text-accent hover:underline`} onClick={() => setBackup(!backup)}>
        {backup ? "Revenir au code du téléphone" : "Téléphone perdu ? Utiliser un code de secours"}
      </button>
      <form action={cancelMfaAction}>
        <FormPending />
        <button type="submit" className={`${link} text-muted hover:text-fg`}>
          Revenir à la connexion
        </button>
      </form>
    </div>
  );
}
