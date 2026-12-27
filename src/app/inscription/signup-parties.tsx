"use client";
/** Inscription : la société, le restaurant, l'accès et les conditions. */
import { apeExample } from "@/lib/structure/naf";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { type SignupState } from "./actions";
import { Label, buttonClass } from "@/components/ui/primitives";
import { PasswordInput } from "@/components/ui/password-input";
import { AuthResult } from "./auth-result";
import { SIGNUP_DONE, SIGNUP_NOT_RECEIVED } from "./texts";
import { MoreSummary, legend, type Champs } from "./signup-champs";

export function PartieSociete({ c }: { c: Champs }) {
  const { field } = c;
  return (
    <fieldset className="space-y-3" data-signup-company>
      {legend(2, "La société")}
      {field("companyName", "Raison sociale", 120, {
        required: true,
        autoComplete: "organization",
        placeholder: "Ex. SAS Les Tilleuls",
      })}
      <details className="group rounded-lg border border-border" data-signup-more>
        <MoreSummary>Plus d’informations (facultatif)</MoreSummary>
        <div className="grid px-3 pb-3 gap-3 sm:grid-cols-2">
          {field("legalForm", "Forme juridique", 40, { placeholder: "Ex. SAS" })}
          {field("vatNumber", "N° TVA intracommunautaire", 20, { placeholder: "FR…" })}
          {field("registeredAddress", "Siège social", 200)}
          {field("representativeName", "Dirigeant", 120)}
          {field("representativeTitle", "Fonction", 80, { placeholder: "Ex. Président" })}
          {field(
            "contactEmail",
            "E-mail de la société",
            200,
            { type: "email", autoComplete: "off" },
            "Reprend votre e-mail de connexion\u00a0: modifiable.",
          )}
          {field(
            "contactPhone",
            "Téléphone de la société",
            25,
            { type: "tel", autoComplete: "tel", placeholder: "01 23 45 67 89" },
            "L'annuaire public ne donne pas le téléphone.",
          )}
        </div>
        <input type="hidden" id="urssaf" name="urssaf" defaultValue="" />
      </details>
    </fieldset>
  );
}

export function PartieRestaurant({ c }: { c: Champs }) {
  const { field } = c;
  return (
    <fieldset className="space-y-3" data-signup-restaurant>
      {legend(3, "Le restaurant")}
      {field("establishmentName", "Nom du restaurant (enseigne)", 120, {
        required: true,
        placeholder: "Ex. Les Tilleuls",
      })}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <div className="col-span-2 sm:col-span-1">
          {field("addressLine", "Adresse", 200, { autoComplete: "address-line1" })}
        </div>
        {field("postalCode", "Code postal", 5, { inputMode: "numeric", autoComplete: "postal-code" })}
        {field("city", "Ville", 80, { required: true, autoComplete: "address-level2" })}
      </div>
      <details className="group rounded-lg border border-border" data-signup-more>
        <MoreSummary>Code APE et convention collective (facultatif)</MoreSummary>
        <div className="grid px-3 pb-3 gap-3 sm:grid-cols-2">
          {field("apeCode", "Code APE", 6, { placeholder: `Ex. ${apeExample()}` })}
          {field(
            "idcc",
            "Convention collective (IDCC)",
            4,
            { inputMode: "numeric", placeholder: "Ex. 1979 (HCR)" },
            "À confirmer avec votre expert-comptable.",
          )}
        </div>
      </details>
    </fieldset>
  );
}

export function PartieAcces({ c }: { c: Champs }) {
  const { field, surFaute, messageFaute } = c;
  return (
    <fieldset className="space-y-3" data-signup-you>
      {legend(4, "Votre accès")}
      <div className="grid grid-cols-2 gap-3">
        {field("firstName", "Prénom", 60, { required: true, autoComplete: "given-name" })}
        {field("lastName", "Nom", 60, { required: true, autoComplete: "family-name" })}
      </div>
      {field("email", "E-mail", 200, { required: true, type: "email", autoComplete: "email" })}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="password" required>
            Mot de passe
          </Label>
          <PasswordInput
            id="password"
            name="password"
            maxLength={256}
            minLength={12}
            required
            autoComplete="new-password"
            aria-describedby="password-aide"
            {...surFaute("password")}
          />
          {messageFaute("password")}
          <p id="password-aide" className="mt-1 text-xs text-muted">
            12 caractères au minimum.
          </p>
        </div>
        <div>
          <Label htmlFor="confirm" required>
            Confirmation
          </Label>
          <PasswordInput id="confirm" name="confirm" maxLength={256} required autoComplete="new-password" />
        </div>
      </div>
    </fieldset>
  );
}

export function Conditions() {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        id="acceptTerms"
        name="acceptTerms"
        required
        className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
      />
      <span>
        J&apos;accepte les{" "}
        <Link href="/cgu" target="_blank" className="text-accent hover:underline">
          conditions générales d&apos;utilisation
        </Link>
        , la{" "}
        <Link href="/confidentialite" target="_blank" className="text-accent hover:underline">
          politique de confidentialité
        </Link>{" "}
        et le{" "}
        <Link href="/sous-traitance" target="_blank" className="text-accent hover:underline">
          contrat de sous-traitance des données
        </Link>
        .
      </span>
    </label>
  );
}

export function AutresChemins() {
  return (
    <>
      <p className="text-center text-xs text-muted">
        Vos modules (HACCP, RH &amp; Planning, Achats, Marketing, Finance) se choisissent à la première connexion.
      </p>
      <p className="text-center text-sm text-muted">
        Déjà un compte&nbsp;?{" "}
        <Link
          href="/login"
          className="text-accent underline underline-offset-2 inline-flex min-h-6 items-center pointer-coarse:min-h-11"
        >
          Se connecter
        </Link>
      </p>
      <p className="text-center text-sm">
        <Link
          href="/decouvrir"
          className="text-muted hover:text-fg inline-flex min-h-6 items-center pointer-coarse:min-h-11"
        >
          ← Retour au site ALTAIR
        </Link>
      </p>
    </>
  );
}

export function ConfirmerAdresse({ state, onCorriger }: { state: SignupState; onCorriger: () => void }) {
  return (
    <AuthResult
      icon={MailCheck}
      tone="accent"
      title="Dernière étape : confirmez votre adresse e-mail"
      data-signup-done
      actions={
        <>
          <Link href="/inscription/renvoyer" className={buttonClass("secondary")}>
            Recevoir un nouveau lien
          </Link>
          <button type="button" className={buttonClass("secondary")} onClick={onCorriger}>
            Corriger mon adresse e-mail
          </button>
        </>
      }
    >
      {state.email && (
        <p>
          Un e-mail vient de partir à <strong className="text-fg [overflow-wrap:anywhere]">{state.email}</strong>.
        </p>
      )}
      <p>{SIGNUP_DONE}</p>
      <p>{SIGNUP_NOT_RECEIVED}</p>
    </AuthResult>
  );
}
