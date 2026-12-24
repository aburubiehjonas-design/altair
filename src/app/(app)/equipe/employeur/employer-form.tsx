"use client";
import { apeExample } from "@/lib/structure/naf";
import { useActionState } from "react";
import { updateEmployerAction, type ActionState } from "./actions";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { PhoneFold } from "@/components/ui/phone-fold";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { SiretAutofill } from "@/components/structure/siret-autofill";
import { AddressField } from "../address-field";

type V = Partial<
  Record<
    | "representativeCivility"
    | "rcsCity"
    | "urssafNumber"
    | "mobilityArea"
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

/** `compact` (v0.286, Administration › établissement) : SIRET, APE et adresse sont dans la fiche de l'établissement juste au-dessus. */
export function EmployerForm({
  establishmentId,
  values,
  compact = false,
}: {
  establishmentId: string;
  values: V;
  compact?: boolean;
}) {
  const [s, a, p] = useActionState<ActionState, FormData>(sansCoupure(updateEmployerAction), {
    status: "idle",
    message: null,
    fieldErrors: {},
  });
  const aSubmit = useKeptSubmit(s, a);
  const f = (k: keyof V, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`em-${k}`} required={required}>
        {label}
      </Label>
      <Input id={`em-${k}`} name={k} defaultValue={values[k] ?? ""} aria-invalid={!!s.fieldErrors[k]} {...props} />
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
      <fieldset className="grid gap-4 border-0 p-0 sm:grid-cols-2">
        <legend className="float-left col-span-full w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
          Signataire des documents
        </legend>
        <div>
          <Label htmlFor="em-representativeCivility">Civilité</Label>
          <select
            id="em-representativeCivility"
            name="representativeCivility"
            defaultValue={values.representativeCivility ?? ""}
            className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
          >
            <option value="">Non précisé</option>
            <option value="Monsieur">Monsieur</option>
            <option value="Madame">Madame</option>
          </select>
        </div>
        {f("representativeName", "Nom et prénom", { placeholder: "Ex. NOM Prénom" }, true)}
        {f("representativeTitle", "Qualité", { placeholder: "Ex. Gérant, Président" })}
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
                representativeName: "em-representativeName",
                representativeTitle: "em-representativeTitle",
                apeCode: "em-apeCode",
                addressLine: "em-addressLine",
                postalCode: "em-postalCode",
                city: "em-city",
                urssaf: "em-urssaf",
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
              placeholder="Tapez l'adresse : code postal et ville se remplissent"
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
            Organismes (repris dans les contrats ; URSSAF obligatoire, retraite complémentaire obligatoire pour les CDD)
          </legend>
          {f("urssaf", "URSSAF de rattachement", { placeholder: "Ex. URSSAF Île-de-France" }, true)}
          {f(
            "urssafNumber",
            "Numéro de cotisant URSSAF",
            { placeholder: "Sur vos courriers ou votre compte URSSAF" },
            true,
          )}
          {f("pensionFund", "Caisse de retraite complémentaire (nom et adresse)")}
          {f("welfareFund", "Prévoyance (nom et adresse)")}
          {f("healthInsurer", "Complémentaire santé (mutuelle)")}
          <div className="sm:col-span-2">{f("occupationalHealth", "Service de prévention et de santé au travail")}</div>
          {f("urssafCode", "Code URSSAF (DPAE)", { maxLength: 3, placeholder: "3 caractères, sur un accusé de DPAE" })}
          {f("occupationalHealthCode", "Code du service de santé au travail (DPAE)", {
            maxLength: 3,
            inputMode: "numeric",
            placeholder: "3 chiffres, sur un accusé de DPAE",
          })}
          <div>
            <Label htmlFor="em-videoSurveillance">Caméras dans l&apos;établissement</Label>
            <select
              id="em-videoSurveillance"
              name="videoSurveillance"
              defaultValue={values.videoSurveillance ?? ""}
              className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
            >
              <option value="">Non précisé</option>
              <option value="oui">Oui</option>
              <option value="non">Non</option>
            </select>
            <p className="mt-1 text-xs text-muted">Non : la clause vidéo n&apos;est pas écrite dans les contrats.</p>
          </div>
          <div className="sm:col-span-2">
            {f("mobilityArea", "Secteur géographique (clause de mobilité des CDI)", {
              placeholder: "Par défaut : la commune de Paris et la petite couronne",
            })}
          </div>
        </fieldset>
      </PhoneFold>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
