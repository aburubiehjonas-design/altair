"use client";
import { useActionState } from "react";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { signupAction, type SignupState } from "./actions";

export function SignupForm({ code }: { code: string }) {
  const [state, action, pending] = useActionState<SignupState, FormData>(sansCoupure(signupAction), {
    status: "idle",
    message: null,
  });
  const keptSubmit = useKeptSubmit(state, action);
  // Fiche déjà connue : le message remplace le formulaire, sinon le client le renvoie sans fin (C04-118).
  if (state.status === "done")
    return (
      <div role="status" data-signup-done>
        <Alert tone="info" title={state.message ?? "C'est noté."} />
      </div>
    );
  return (
    <form action={action} onSubmit={keptSubmit} className="space-y-3" data-loyalty-signup>
      <input type="hidden" name="code" value={code} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="f-first" required>
            Prénom
          </Label>
          <Input id="f-first" name="firstName" required maxLength={60} autoComplete="given-name" />
        </div>
        <div>
          <Label htmlFor="f-last" required>
            Nom
          </Label>
          <Input id="f-last" name="lastName" required maxLength={80} autoComplete="family-name" />
        </div>
      </div>
      <div>
        <Label htmlFor="f-mail">E-mail</Label>
        <Input id="f-mail" name="email" type="email" maxLength={200} autoComplete="email" />
      </div>
      <div>
        <Label htmlFor="f-tel">Ou téléphone</Label>
        <Input id="f-tel" name="phone" type="tel" maxLength={30} autoComplete="tel" />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="consentEmail" value="1" className="mt-0.5 h-5 w-5 shrink-0" />
        <span>Je veux recevoir les nouvelles du restaurant par e-mail (facultatif)</span>
      </label>
      {state.message && <Alert tone="danger" title={state.message} />}
      <Button type="submit" className="h-11 w-full" disabled={pending}>
        {pending ? "…" : "Créer ma carte"}
      </Button>
    </form>
  );
}
