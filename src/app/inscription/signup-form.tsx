"use client";
import { sansCoupureErreur } from "@/lib/web/coupure-reseau";
import { apeExample } from "@/lib/structure/naf";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, MailCheck } from "lucide-react";
import { signupAction, signupSiretAction, type SignupState } from "./actions";
import { Button, Input, Label, buttonClass } from "@/components/ui/primitives";
import { EmailInput } from "@/components/ui/email-input";
import { PasswordInput, verifierConfirmation } from "@/components/ui/password-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { SiretAutofill } from "@/components/structure/siret-autofill";
import type { CompanyFacts } from "@/lib/structure/company-facts";
import { AuthResult } from "./auth-result";
import { premiereFaute } from "@/lib/structure/controles-inscription";
import { SIGNUP_DONE, SIGNUP_NOT_RECEIVED } from "./texts";

/** Champs remplis par l'annuaire public : identifiant HTML = nom du champ envoyé. */
const FILL = {
  legalName: "companyName",
  legalForm: "legalForm",
  vatNumber: "vatNumber",
  registeredAddress: "registeredAddress",
  representativeName: "representativeName",
  representativeTitle: "representativeTitle",
  urssaf: "urssaf",
  tradeName: "establishmentName",
  addressLine: "addressLine",
  postalCode: "postalCode",
  city: "city",
  apeCode: "apeCode",
} as const;

const setIfEmpty = (id: string, v: string | null | undefined) => {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el || !v || el.value.trim()) return false;
  el.value = v;
  return true;
};

/** Cases facultatives repliées : toute la ligne s'ouvre au doigt, et une flèche la distingue d'une case à remplir. */
const MoreSummary = ({ children }: { children: ReactNode }) => (
  <summary className="flex min-h-11 items-center justify-between gap-2 px-3 text-sm font-medium text-muted">
    {children}
    <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
  </summary>
);

/** Une case fautive repliée n'est pas montrée par le navigateur : le bouton d'envoi semblait ne rien faire. */
const ouvrirAutour = (el: Element | null) => {
  const repli = el?.closest("details");
  if (repli) repli.open = true;
};

const Auto = () => (
  <span
    className="ml-1.5 rounded-full bg-success/12 px-1.5 py-px align-middle text-xs font-semibold text-success"
    data-auto-tag
  >
    auto
  </span>
);

/**
 * Inscription d'un restaurant (v0.348, demande du porteur du 12/12/2026) : le SIRET d'abord, puis la fiche se remplit toute seule
 * depuis l'annuaire public (société, dirigeant, restaurant, adresse, APE, convention collective). Tout reste modifiable.
 * L'annuaire ne publie ni e-mail ni téléphone : l'e-mail de la société reprend l'e-mail de connexion, le téléphone est à taper.
 * Les modules ne se choisissent plus ici : écran de choix à la première connexion.
 * Audit 60 métiers A-23 (v0.552) : seuls les champs obligatoires restent visibles ; le reste est replié (« facultatif »).
 * `offre` : rappel de la période gratuite, retiré une fois le lien parti (il annonçait encore des places à prendre). */
export function SignupForm({ stamp, offre }: { stamp: string; offre?: ReactNode }) {
  const [state, action, pending] = useActionState<SignupState, FormData>(sansCoupureErreur(signupAction), {
    done: false,
    error: null,
  });
  // Adresse e-mail mal tapée, vue seulement après l'envoi : « Corriger mon adresse » rouvre le formulaire, saisie gardée.
  const saisie = useRef<FormData | null>(null);
  const [repris, setRepris] = useState<SignupState | null>(null);
  const envoyer = (f: FormData) => {
    saisie.current = f;
    action(f);
  };
  const envoi = useKeptSubmit(state, envoyer);
  // Faute de frappe vue avant l'envoi : rien ne part, les mots de passe restent. La réponse du serveur prend la même place.
  const [avant, setAvant] = useState<SignupState | null>(null);
  const [corrige, setCorrige] = useState<SignupState | null>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const f = premiereFaute(new FormData(e.currentTarget));
    setAvant(f && { done: false, ...f });
    if (!f) return envoi(e);
    e.preventDefault();
  };
  const faute = avant ?? state;
  const champFautif = faute.error && faute.field !== "acceptTerms" ? faute.field : undefined;
  useEffect(() => {
    if (!champFautif) return;
    const el = document.getElementById(champFautif);
    ouvrirAutour(el);
    el?.focus();
  }, [faute, champFautif]);
  const enFaute = (id: string) => champFautif === id && corrige !== faute;
  const surFaute = (id: string) =>
    enFaute(id) ? { "aria-invalid": true, "aria-describedby": `${id}-erreur` } : undefined;
  const messageFaute = (id: string) =>
    enFaute(id) && (
      <p id={`${id}-erreur`} role="alert" className="mt-1 text-sm text-danger" data-signup-erreur>
        {faute.error}
      </p>
    );
  const parti = state.done && repris !== state;
  useEffect(() => {
    if (parti) window.scrollTo({ top: 0 });
  }, [parti]);
  useEffect(() => {
    if (!repris || !saisie.current) return;
    for (const [nom, valeur] of saisie.current) {
      const el = document.getElementById(nom);
      if (el instanceof HTMLInputElement && typeof valeur === "string" && !["password", "confirm"].includes(nom))
        if (el.type === "checkbox") el.checked = true;
        else el.value = valeur;
    }
    document.getElementById("email")?.focus();
  }, [repris]);
  const [auto, setAuto] = useState<ReadonlySet<string>>(new Set());

  // E-mail de la société : reprend l'e-mail de connexion tant qu'il n'a pas été changé à la main.
  useEffect(() => {
    const login = document.getElementById("email") as HTMLInputElement | null;
    const co = document.getElementById("contactEmail") as HTMLInputElement | null;
    if (!login || !co) return;
    let mirrored = co.value;
    const sync = () => {
      if (!co.value.trim() || co.value === mirrored) {
        co.value = login.value;
        mirrored = login.value;
      }
    };
    login.addEventListener("input", sync);
    return () => login.removeEventListener("input", sync);
  }, [repris]);

  if (parti)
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
            <button type="button" className={buttonClass("secondary")} onClick={() => setRepris(state)}>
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

  const onFacts = (f: CompanyFacts): string[] => {
    const done = new Set<string>(
      Object.entries(FILL)
        .filter(([k]) => {
          const v =
            k === "representativeName"
              ? f.representative?.name
              : k === "representativeTitle"
                ? f.representative?.title
                : k === "tradeName"
                  ? (f.tradeName ?? f.legalName)
                  : f[k as keyof CompanyFacts];
          return typeof v === "string" && !!v;
        })
        .map(([, id]) => id),
    );
    const extra: string[] = [];
    if (f.idcc && setIfEmpty("idcc", f.idcc)) {
      done.add("idcc");
      extra.push("convention collective");
    }
    // Dirigeant personne physique : son prénom et son nom deviennent ceux du compte, si la personne ne les a pas encore tapés.
    const r = f.representative;
    if (r && !r.isCompany) {
      const [first, ...rest] = r.name.split(" ");
      const last = rest.join(" ");
      if (first && last && setIfEmpty("firstName", first)) done.add("firstName");
      const nice = last
        .toLowerCase()
        .replace(/(^|[\s'’-])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
      if (last && setIfEmpty("lastName", nice)) {
        done.add("lastName");
        extra.push("prénom et nom");
      }
    }
    setAuto(done);
    return extra;
  };

  const field = (
    id: string,
    label: string,
    max: number,
    extra: Record<string, string | boolean> = {},
    help?: ReactNode,
  ) => {
    const Champ = extra.type === "email" ? EmailInput : Input;
    return (
      <div>
        <Label htmlFor={id} required={!!extra.required}>
          {label}
          {auto.has(id) && <Auto />}
        </Label>
        <Champ
          id={id}
          name={id}
          maxLength={max}
          {...extra}
          {...surFaute(id)}
          className={auto.has(id) ? "border-success/50 bg-success/6" : undefined}
          onInput={() =>
            auto.has(id) &&
            setAuto((s) => {
              const n = new Set(s);
              n.delete(id);
              return n;
            })
          }
        />
        {messageFaute(id)}
        {help && <p className="mt-1 text-xs text-muted">{help}</p>}
      </div>
    );
  };
  const legend = (n: number, t: string) => (
    <legend className="mb-3 flex items-center gap-2 text-base font-semibold text-fg">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs text-accent">
        {n}
      </span>
      {t}
    </legend>
  );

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

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="acceptTerms" required className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]" />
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
      {faute.error && !champFautif && (
        <p role="alert" className="text-sm text-danger">
          {faute.error}
        </p>
      )}
      <Button type="submit" className="h-11 w-full pointer-coarse:h-12" disabled={pending}>
        {pending ? "Création du compte…" : "Créer mon compte"}
      </Button>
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
    </form>
  );
}
