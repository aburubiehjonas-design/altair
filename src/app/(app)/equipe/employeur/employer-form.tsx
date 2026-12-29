"use client";
import { KeptSelect } from "@/components/ui/kept-select";
import { apeExample } from "@/lib/structure/naf";
import { useActionState } from "react";
import { updateEmployerAction, type ActionState } from "./actions";
import { SharedCompanyNote } from "@/components/team/shared-company-note";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { PhoneFold } from "@/components/ui/phone-fold";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { SiretAutofill } from "@/components/structure/siret-autofill";
import { CHAMPS_RESTAURANT } from "@/lib/team/mentions-restaurant";
import { AddressField } from "../address-field";

type V = Partial<
  Record<
    | "representativeCivility"
    | "rcsCity"
    | "urssafNumber"
    | "mobilityArea"
    | "mobilityDefault"
    | "representativeName"
    | "representativeTitle"
    | "siret"
    | "apeCode"
    | "addressLine"
    | "postalCode"
    | "city"
    | "urssaf"
    | "pensionFund"
    | "welfareFund"
    | "healthInsurer"
    | "occupationalHealth"
    | "urssafCode"
    | "occupationalHealthCode"
    | "videoSurveillance",
    string | null
  >
>;

const ORGANISMES = [
  "urssaf",
  "urssafNumber",
  "pensionFund",
  "welfareFund",
  "healthInsurer",
  "occupationalHealth",
  "urssafCode",
  "occupationalHealthCode",
  "videoSurveillance",
  "mobilityArea",
] as const satisfies readonly (keyof V)[];

const FIELD_NAMES = [
  "representativeCivility",
  "representativeName",
  "representativeTitle",
  "rcsCity",
  "siret",
  "apeCode",
  "addressLine",
  "postalCode",
  "city",
  ...ORGANISMES,
] as const satisfies readonly (keyof V)[];

/** Champs de l'établissement ; tous les autres appartiennent à la société. */
/** Cases difficiles : où trouver l'information. */
const AIDES: Partial<Record<keyof V, string>> = {
  representativeTitle: "La fonction écrite sur le Kbis : gérant, président…",
  rcsCity: "La ville du tribunal qui a enregistré la société. Sur le Kbis, elle est après « RCS ».",
  apeCode: "L'activité déclarée du restaurant. Il est sur l'avis de situation INSEE et sur les bulletins de paie.",
  urssaf: "L'URSSAF de la région où est le restaurant. Son nom est en haut de ses courriers.",
  urssafNumber: "Le numéro de compte de la société à l'URSSAF, sur ses courriers et dans l'espace en ligne.",
  pensionFund:
    "L'organisme qui gère la retraite complémentaire de vos salariés. Son nom est sur les bulletins de paie.",
  welfareFund: "L'assurance qui couvre les arrêts longs, l'invalidité et le décès de vos salariés.",
  healthInsurer: "La mutuelle d'entreprise proposée à vos salariés.",
  occupationalHealth: "Le centre qui fait les visites médicales de vos salariés.",
};
const OWN_FIELDS = new Set<keyof V>(["siret", "apeCode", "addressLine", "postalCode", "city", ...CHAMPS_RESTAURANT]);

/** `compact` (v0.286, Réglages › Mes restaurants) : SIRET, APE et adresse sont dans la fiche de l'établissement juste au-dessus. */
export function EmployerForm({
  establishmentId,
  values,
  compact = false,
  locked = false,
}: {
  establishmentId: string;
  values: V;
  compact?: boolean;
  /** Mentions de la société en lecture seule : la personne ne gère pas tous ses établissements (C13-022). */
  locked?: boolean;
}) {
  const [s, a, p] = useActionState<ActionState, FormData>(sansCoupure(updateEmployerAction), {
    status: "idle",
    message: null,
    fieldErrors: {},
  });
  const aSubmit = useKeptSubmit(s, a);
  // Lecture seule : les valeurs partent quand même avec le formulaire, pour que l'adresse s'enregistre sans rien effacer.
  const fixed = (k: keyof V) => locked && !OWN_FIELDS.has(k);
  const f = (k: keyof V, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`em-${k}`} required={required} aide={AIDES[k]}>
        {label}
      </Label>
      <Input
        id={`em-${k}`}
        name={k}
        defaultValue={values[k] ?? ""}
        aria-invalid={!!s.fieldErrors[k]}
        {...props}
        {...(fixed(k) ? { readOnly: true, className: "bg-surface-2" } : {})}
      />
      {s.fieldErrors[k] && <p className="mt-1 text-xs text-danger">{s.fieldErrors[k]}</p>}
    </div>
  );
  // Ouvert s'il manque un champ obligatoire ou si le serveur en refuse un : une erreur n'est jamais cachée.
  const organismesOpen = !values.urssaf || !values.urssafNumber || ORGANISMES.some((k) => !!s.fieldErrors[k]);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-8">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input
        type="hidden"
        name={CHAMPS_LUS}
        value={champsLus(Object.fromEntries(FIELD_NAMES.map((k) => [k, values[k]])))}
      />
      {compact && <input type="hidden" name="keepEstablishment" value="1" />}
      {locked && (
        <>
          <SharedCompanyNote />
          <input type="hidden" name="representativeCivility" value={values.representativeCivility ?? ""} />
        </>
      )}
      <fieldset className="grid gap-4 border-0 p-0 sm:grid-cols-2">
        <legend className="float-left col-span-full w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
          Signataire des documents
        </legend>
        <div>
          <Label htmlFor="em-representativeCivility">Civilité</Label>
          <KeptSelect
            id="em-representativeCivility"
            name="representativeCivility"
            disabled={locked}
            defaultValue={values.representativeCivility ?? ""}
            className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
          >
            <option value="">Non précisé</option>
            <option value="Monsieur">Monsieur</option>
            <option value="Madame">Madame</option>
          </KeptSelect>
        </div>
        {f("representativeName", "Nom et prénom", { placeholder: "Ex. NOM Prénom" }, true)}
        {f("representativeTitle", "Fonction", { placeholder: "Ex. Gérant, Président" })}
        {compact && f("rcsCity", "Ville du RCS", { placeholder: "Ex. Paris" })}
      </fieldset>
      {!compact && (
        <fieldset className="grid gap-4 border-0 p-0 sm:grid-cols-2">
          <legend className="float-left col-span-full w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
            Établissement
          </legend>
          <div className="sm:col-span-2">
            {f("siret", "SIRET", { inputMode: "numeric", placeholder: "14 chiffres" }, true)}
            <SiretAutofill
              inputId="em-siret"
              fill={{
                ...(locked
                  ? {}
                  : {
                      representativeName: "em-representativeName",
                      representativeTitle: "em-representativeTitle",
                      urssaf: "em-urssaf",
                    }),
                apeCode: "em-apeCode",
                addressLine: "em-addressLine",
                postalCode: "em-postalCode",
                city: "em-city",
              }}
            />
          </div>
          {f("apeCode", "Code APE", { placeholder: `Ex. ${apeExample()}` })}
          {f("rcsCity", "Ville du RCS", { placeholder: "Ex. Paris" })}
          <div className="sm:col-span-2">
            <Label htmlFor="em-addressLine" required>
              Adresse
            </Label>
            <AddressField
              id="em-addressLine"
              name="addressLine"
              kind="address"
              defaultValue={values.addressLine ?? ""}
              invalid={!!s.fieldErrors.addressLine}
              fill={{ postalCode: "em-postalCode", city: "em-city" }}
              placeholder="Numéro et rue, puis choisissez"
            />
            {s.fieldErrors.addressLine && <p className="mt-1 text-xs text-danger">{s.fieldErrors.addressLine}</p>}
          </div>
          {f("postalCode", "Code postal", { inputMode: "numeric" })}
          {f("city", "Ville")}
        </fieldset>
      )}
      {/* Au téléphone, replié une fois l'URSSAF remplie : l'onglet faisait plus de cinq écrans (audit 360° C07-014). */}
      <PhoneFold label="Organismes, codes DPAE et caméras" open={organismesOpen}>
        <fieldset className="grid gap-4 border-0 p-0 sm:grid-cols-2">
          <legend className="float-left col-span-full w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
            Pour ce restaurant
          </legend>
          <p className="col-span-full text-xs text-muted" data-own-mentions>
            Repris dans ses contrats et ses DPAE. Un autre restaurant de la société a les siens.
          </p>
          {f("urssaf", "URSSAF de rattachement", { placeholder: "Ex. URSSAF Île-de-France" }, true)}
          {f("urssafNumber", "Numéro de cotisant URSSAF", {}, true)}
          <div className="sm:col-span-2">{f("occupationalHealth", "Service de prévention et de santé au travail")}</div>
          {f("urssafCode", "Code URSSAF (DPAE)", { maxLength: 3, placeholder: "3 caractères, accusé de DPAE" })}
          {f("occupationalHealthCode", "Code santé au travail (DPAE)", {
            maxLength: 3,
            inputMode: "numeric",
            placeholder: "3 chiffres, accusé de DPAE",
          })}
          <div>
            <Label htmlFor="em-videoSurveillance">Caméras dans l&apos;établissement</Label>
            <KeptSelect
              id="em-videoSurveillance"
              name="videoSurveillance"
              defaultValue={values.videoSurveillance ?? ""}
              className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
            >
              <option value="">Non précisé</option>
              <option value="oui">Oui</option>
              <option value="non">Non</option>
            </KeptSelect>
            <p className="mt-1 text-xs text-muted">Non : la clause vidéo n&apos;est pas écrite dans les contrats.</p>
          </div>
          <div className="sm:col-span-2">
            {f("mobilityArea", "Secteur géographique (clause de mobilité des CDI)", {
              "aria-describedby": values.mobilityDefault ? "em-mobility-defaut" : undefined,
            })}
            {values.mobilityDefault && (
              <p id="em-mobility-defaut" className="mt-1 text-xs text-muted">
                Laissé vide : {values.mobilityDefault}.
              </p>
            )}
          </div>
        </fieldset>
        <fieldset className="mt-8 grid gap-4 border-0 p-0 sm:grid-cols-2">
          <legend className="float-left col-span-full w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
            Organismes de la société
          </legend>
          <p className="col-span-full text-xs text-muted">Retraite complémentaire obligatoire pour les CDD.</p>
          {f("pensionFund", "Caisse de retraite complémentaire", { placeholder: "Nom et adresse" })}
          {f("welfareFund", "Prévoyance", { placeholder: "Nom et adresse" })}
          {f("healthInsurer", "Complémentaire santé (mutuelle)")}
        </fieldset>
      </PhoneFold>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer"}
      </Button>
      <div aria-live="polite" className="empty:-mt-8">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
