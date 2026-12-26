"use client";
import { useState, type ReactNode } from "react";
import { signupSiretAction } from "./actions";
import { Button, Input, Label } from "@/components/ui/primitives";
import { verifierConfirmation } from "@/components/ui/password-input";
import { SiretAutofill } from "@/components/structure/siret-autofill";
import type { CompanyFacts } from "@/lib/structure/company-facts";
import { faireChamps, legend } from "./signup-champs";
import { FILL, remplirDepuisAnnuaire } from "./signup-annuaire";
import { ouvrirAutour, useInscription } from "./signup-etat";
import {
  AutresChemins,
  Conditions,
  ConfirmerAdresse,
  PartieAcces,
  PartieRestaurant,
  PartieSociete,
} from "./signup-parties";

/**
 * Inscription d'un restaurant (v0.348, demande du porteur du 12/12/2026) : le SIRET d'abord, puis la fiche se remplit toute seule
 * depuis l'annuaire public (société, dirigeant, restaurant, adresse, APE, convention collective). Tout reste modifiable.
 * L'annuaire ne publie ni e-mail ni téléphone : l'e-mail de la société reprend l'e-mail de connexion, le téléphone est à taper.
 * Les modules ne se choisissent plus ici : écran de choix à la première connexion.
 * Audit 60 métiers A-23 (v0.552) : seuls les champs obligatoires restent visibles ; le reste est replié (« facultatif »).
 * `offre` : rappel de la période gratuite, retiré une fois le lien parti (il annonçait encore des places à prendre). */
export function SignupForm({ stamp, offre }: { stamp: string; offre?: ReactNode }) {
  const inscription = useInscription();
  const { state, pending, envoyer, submit, faute, champFautif, setCorrige, parti, setRepris } = inscription;
  const [auto, setAuto] = useState<ReadonlySet<string>>(new Set());

  if (parti) return <ConfirmerAdresse state={state} onCorriger={() => setRepris(state)} />;

  const onFacts = (f: CompanyFacts): string[] => {
    const { remplies, extra } = remplirDepuisAnnuaire(f);
    setAuto(remplies);
    return extra;
  };

  const c = faireChamps(inscription, auto, setAuto);
  const { surFaute, messageFaute } = c;

  return (
    <form
      action={envoyer}
      onSubmit={submit}
      onInvalidCapture={(e) => {
        const el = e.target as HTMLInputElement;
        // L'e-mail de la société recopie celui du compte : la même faute se corrige dans la case visible.
        const copie =
          el.id === "contactEmail" && el.value === e.currentTarget.querySelector<HTMLInputElement>("#email")?.value;
        if (!copie) ouvrirAutour(el);
      }}
      onInput={verifierConfirmation}
      onChange={(e) => {
        if ((e.target as Element).id === champFautif) setCorrige(faute);
      }}
      className="space-y-8"
      data-signup-form
    >
      {offre}
      <input type="hidden" name="stamp" value={state.stamp ?? stamp} />
      {/* Champ piège invisible : laissé vide par une personne, rempli par les robots. */}
      <div aria-hidden="true" className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">
        <label htmlFor="website">Site web (ne pas remplir)</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      <fieldset data-signup-siret>
        {legend(1, "Votre SIRET")}
        <Label htmlFor="siret">SIRET du restaurant</Label>
        <Input
          id="siret"
          name="siret"
          inputMode="numeric"
          autoComplete="off"
          maxLength={20}
          placeholder="123 456 789 00012"
          className="h-12! text-lg! font-semibold tracking-[0.08em]"
          {...surFaute("siret")}
        />
        {messageFaute("siret")}
        <SiretAutofill
          inputId="siret"
          lookup={signupSiretAction}
          fill={FILL}
          onFacts={onFacts}
          hint="Société, dirigeant, adresse, code APE et convention collective se remplissent tout seuls depuis l'annuaire public des entreprises. Sans SIRET, remplissez les cases à la main."
          footnote="Relisez les cases remplies : tout reste modifiable. L'annuaire ne publie ni l'e-mail ni le téléphone de la société."
        />
      </fieldset>

      <PartieSociete c={c} />
      <PartieRestaurant c={c} />
      <PartieAcces c={c} />
      <Conditions />
      {faute.error && !champFautif && (
        <p role="alert" className="text-sm text-danger">
          {faute.error}
        </p>
      )}
      <Button type="submit" className="h-11 w-full pointer-coarse:h-12" disabled={pending}>
        {pending ? "Création du compte…" : "Créer mon compte"}
      </Button>
      <AutresChemins />
    </form>
  );
}
