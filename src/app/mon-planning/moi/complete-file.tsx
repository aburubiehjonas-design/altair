import { myDateField, mySubmit } from "@/components/team/my-space/styles";
import { cn } from "@/components/ui/cn";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { CountryField } from "@/components/ui/country-field";
import { AddressField } from "@/app/(app)/equipe/address-field";
import { SELF_FILL_FIELDS, type SelfFillField } from "@/lib/services/account/onboarding";
import { completeMyFileAction, lookupMyAddressAction } from "../espace-actions";

const LABEL: Record<SelfFillField, string> = {
  birthDate: "Date de naissance",
  birthPlace: "Commune de naissance",
  nationality: "Nationalité",
  addressLine: "Adresse",
  postalCode: "Code postal",
  city: "Ville",
  emergencyContact: "Personne à prévenir",
  emergencyPhone: "Son téléphone",
  socialSecurity: "Numéro de sécurité sociale",
  iban: "IBAN (pour votre salaire)",
};

/** Mon espace › Moi : ce qui manque sur la fiche, rempli par le salarié lui-même (audit RH R-13). */
export function CompleteMyFile({
  missing,
  known,
}: {
  missing: SelfFillField[];
  /** Déjà sur la fiche : repris à côté de la rue quand c'est elle qui manque. */
  known: { postalCode: string | null; city: string | null };
}) {
  // La rue manque : le code postal et la ville l'accompagnent toujours, une suggestion remplit les trois.
  const street = missing.includes("addressLine");
  const shown = SELF_FILL_FIELDS.filter((k) => missing.includes(k) || (street && (k === "postalCode" || k === "city")));
  // Côte à côte seulement si les deux manquent : seule, « Ville » n'occupait que la moitié de la ligne.
  const pair = shown.includes("postalCode") && shown.includes("city");
  return (
    <section className="mb-4 rounded-2xl border border-accent/30 bg-accent-soft/40 px-4 py-4" data-complete-file>
      <h2 className="text-body font-bold text-fg">Complétez votre fiche</h2>
      <p className="mb-3 text-xs text-muted">
        {missing.length} information{missing.length > 1 ? "s" : ""} manque{missing.length > 1 ? "nt" : ""} pour votre
        contrat et votre salaire. Votre responsable vérifie ensuite. Sécurité sociale et IBAN sont chiffrés.
      </p>
      <ActionForm
        action={completeMyFileAction}
        hidden={{ "connu-postalCode": known.postalCode ?? "", "connu-city": known.city ?? "" }}
        submit="Enregistrer"
        className="space-y-3"
        buttonClass={mySubmit}
      >
        <div className="grid grid-cols-2 gap-3">
          {shown.map((k) => (
            <div
              key={k}
              className={cn(
                "min-w-0",
                // Tablette : deux champs par ligne, la rue garde toute la largeur.
                !(pair && (k === "postalCode" || k === "city")) &&
                  (k === "addressLine" ? "col-span-2" : "col-span-2 md:col-span-1"),
              )}
            >
              <Label htmlFor={`cf-${k}`}>{LABEL[k]}</Label>
              {k === "nationality" ? (
                <CountryField id={`cf-${k}`} name={k} mode="nationality" defaultValue="" />
              ) : k === "birthPlace" || k === "addressLine" ? (
                <AddressField
                  id={`cf-${k}`}
                  name={k}
                  kind={k === "birthPlace" ? "municipality" : "address"}
                  defaultValue=""
                  lookup={lookupMyAddressAction}
                  placeholder={
                    k === "birthPlace" ? "Tapez la commune, ALTAIR propose" : "Tapez l'adresse, ALTAIR propose"
                  }
                  fill={k === "addressLine" ? { postalCode: "cf-postalCode", city: "cf-city" } : {}}
                />
              ) : (
                <Input
                  id={`cf-${k}`}
                  name={k}
                  defaultValue={k === "postalCode" || k === "city" ? (known[k] ?? "") : undefined}
                  type={k === "birthDate" ? "date" : k === "emergencyPhone" ? "tel" : "text"}
                  // Champ date d'iOS : largeur minimale native, il sortait de sa case.
                  className={k === "birthDate" ? myDateField : undefined}
                  // Au clavier complet : numéro de sécurité sociale né en Corse (« 2A »), code postal étranger (« B-1050 »).
                  // Jamais gardés dans le téléphone avec le reste de la saisie.
                  data-secret={k === "iban" || k === "socialSecurity" ? "" : undefined}
                  autoCapitalize={
                    k === "postalCode" || k === "iban" || k === "socialSecurity" ? "characters" : undefined
                  }
                  spellCheck={k === "iban" || k === "socialSecurity" ? false : undefined}
                  autoComplete={
                    k === "postalCode"
                      ? "postal-code"
                      : k === "city"
                        ? "address-level2"
                        : k === "birthDate"
                          ? "bday"
                          : "off"
                  }
                />
              )}
            </div>
          ))}
        </div>
      </ActionForm>
    </section>
  );
}
