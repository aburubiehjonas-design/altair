import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { CountryField } from "@/components/ui/country-field";
import { AddressField } from "@/app/(app)/equipe/address-field";
import type { SelfFillField } from "@/lib/services/account/onboarding";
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
export function CompleteMyFile({ missing }: { missing: SelfFillField[] }) {
  return (
    <section className="mb-4 rounded-2xl border border-accent/30 bg-accent-soft/40 px-4 py-4" data-complete-file>
      <h2 className="text-body font-bold text-fg">Complétez votre fiche</h2>
      <p className="mb-3 text-xs text-muted">
        {missing.length} information{missing.length > 1 ? "s" : ""} manque{missing.length > 1 ? "nt" : ""} pour votre
        contrat et votre salaire. Votre responsable vérifie ensuite. Sécurité sociale et IBAN sont chiffrés.
      </p>
      <ActionForm action={completeMyFileAction} submit="Enregistrer" className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {missing.map((k) => (
            <div key={k} className={k === "postalCode" || k === "city" || k === "birthDate" ? "" : "col-span-2"}>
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
                  type={k === "birthDate" ? "date" : k === "emergencyPhone" ? "tel" : "text"}
                  // Numéro de sécurité sociale au clavier complet : né en Corse, il contient « 2A » ou « 2B ».
                  inputMode={k === "postalCode" ? "numeric" : undefined}
                  // Jamais gardés dans le téléphone avec le reste de la saisie.
                  data-secret={k === "iban" || k === "socialSecurity" ? "" : undefined}
                  autoCapitalize={k === "iban" || k === "socialSecurity" ? "characters" : undefined}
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
