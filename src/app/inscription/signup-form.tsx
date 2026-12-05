"use client";
import Link from "next/link";
import { useActionState } from "react";
import { signupAction, type SignupState } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { SIGNUP_DONE } from "./texts";
import { PACKS } from "@/lib/modules/packs";

const field = (id: string, label: string, max: number, extra: Record<string, string | boolean> = {}) => (
  <div><Label htmlFor={id} required>{label}</Label><Input id={id} name={id} required maxLength={max} {...extra} /></div>
);

export function SignupForm({ stamp }: { stamp: string }) {
  const [state, action, pending] = useActionState<SignupState, FormData>(signupAction, { done: false, error: null });
  const submit = useKeptSubmit(state, action);
  if (state.done) return (
    <div role="status" className="space-y-3 text-sm" data-signup-done>
      <p className="font-medium text-fg">Merci ! Dernière étape : confirmez votre adresse e-mail.</p>
      <p>{SIGNUP_DONE}</p>
      <p className="text-muted">Rien reçu après quelques minutes ? Vérifiez les courriers indésirables, puis <Link href="/inscription/renvoyer" className="text-accent hover:underline">demandez un nouveau lien</Link>.</p>
      <Link href="/login" className="text-accent hover:underline">Aller à la connexion</Link>
    </div>
  );
  return (
    <form action={action} onSubmit={submit} className="space-y-4" data-signup-form>
      <input type="hidden" name="stamp" value={stamp} />
      {/* Champ piège invisible : laissé vide par une personne, rempli par les robots. */}
      <div aria-hidden="true" className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">
        <label htmlFor="website">Site web (ne pas remplir)</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      <fieldset className="space-y-2" data-signup-packs>
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Vos modules (un, deux ou les trois)</legend>
        {PACKS.map((p) => (
          <label key={p.code} className="flex cursor-pointer items-start gap-3 rounded-[12px] border border-border bg-surface p-3 hover:border-border-strong has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40">
            <input type="checkbox" name="packs" value={p.code} defaultChecked className="mt-1 accent-[var(--accent)]" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-fg">Logiciel et tableau de bord {p.label}</span>
              <span className="block text-xs leading-snug text-muted">{p.pitch}</span>
            </span>
          </label>
        ))}
        <p className="text-xs text-muted">Vous pourrez ajouter ou retirer un module plus tard, depuis l&apos;accueil.</p>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Votre restaurant</legend>
        {field("companyName", "Nom de la société (raison sociale)", 120, { autoComplete: "organization", placeholder: "Ex. SAS Le Bon Coin" })}
        <div className="grid gap-3 sm:grid-cols-2">
          {field("establishmentName", "Nom du restaurant", 120, { placeholder: "Ex. Le Bon Coin" })}
          {field("city", "Ville", 80, { autoComplete: "address-level2" })}
        </div>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Vous</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("firstName", "Prénom", 60, { autoComplete: "given-name" })}
          {field("lastName", "Nom", 60, { autoComplete: "family-name" })}
        </div>
        {field("email", "Adresse e-mail", 200, { type: "email", autoComplete: "email" })}
        {field("password", "Mot de passe (12 caractères minimum, lettres et chiffres)", 256, { type: "password", autoComplete: "new-password", minLength: "12" })}
        {field("confirm", "Confirmer le mot de passe", 256, { type: "password", autoComplete: "new-password" })}
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="acceptTerms" required className="mt-1 accent-[var(--accent)]" />
        <span>J&apos;accepte les <Link href="/cgu" target="_blank" className="text-accent hover:underline">conditions générales d&apos;utilisation</Link> et la <Link href="/confidentialite" target="_blank" className="text-accent hover:underline">politique de confidentialité</Link>.</span>
      </label>
      {state.error && <p role="alert" className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{state.error}</p>}
      <Button type="submit" className="w-full" disabled={pending}>{pending ? "Création du compte…" : "Créer mon compte"}</Button>
      <p className="text-center text-sm text-muted">Déjà un compte ? <Link href="/login" className="text-accent hover:underline">Se connecter</Link></p>
    </form>
  );
}
